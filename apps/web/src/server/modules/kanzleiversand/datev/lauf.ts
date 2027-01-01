import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { datevUebertragungen, datevVerbindungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import { UserError } from "../../../errors.ts";
import { loadFile, storeFile } from "../../../storage.ts";
import { type Auftrag, liesAuftrag, sendeStapel, sucheAuftraege, zugangVon } from "./api.ts";
import { dateienMitStand, sendeBelege, type Uebertragung } from "./belege.ts";
import type { DatevFehler } from "./fehler.ts";
import { NichtVerbunden, SYSTEM, verbindung, zugriffstoken } from "./konto.ts";
import { altesProtokollLoeschen } from "./protokoll.ts";
import { pruefeVerbindung } from "./pruefung.ts";
import { gibFrei, uebergebene } from "./stapelbuchungen.ts";
import { baueStapel, buchungenIm, imExportprotokoll } from "./uebertragung.ts";

/*
 * Der Hintergrundlauf: Belege → Stapel bauen und einfrieren → übergeben → Auftrag abfragen. Jeder Schritt steht vor seiner Wirkung in
 * der Datenbank. Der Stapel geht hinaus, nachdem „uebergabe“ dort steht; fehlt danach die Antwort, auch nach einem Absturz, sucht
 * OpenBuch den Auftrag in DATEV und sendet nur, wenn er dort sicher nicht ist.
 */

const u = datevUebertragungen;
const MINUTE = 60_000;
const STUNDE = 60 * MINUTE;
const TAG = 24 * STUNDE;
/** So lange gehört eine Übertragung einem Lauf; mit jeder Datei beginnt die Frist neu */
const FRIST = 10 * MINUTE;
/** So lange sucht OpenBuch nach einem Stapel ohne Antwort, bevor „nicht gefunden“ gilt */
const SUCHEN = 30 * MINUTE;
const WARTEN = [1, 5, 15, 30, 60, 60, 60];
/** Mehr nimmt DATEV je Stapel nicht an */
const MAX_SAETZE = 99_999;
const MAX_STAPEL_BYTES = 50 * 1024 * 1024;

type Werte = Partial<typeof datevUebertragungen.$inferInsert>;

/** Ändert nur, was noch in diesem Stand ist; null = ein anderer Lauf oder ein Mensch war schneller */
const aendere = (zeile: Uebertragung, werte: Werte): Promise<Uebertragung | null> =>
  withActor(SYSTEM, async (tx) => {
    const [neu] = await tx
      .update(u)
      .set(werte)
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning();
    return neu ?? null;
  });

const spaeter = (ms: number, werte: Werte = {}): Werte => ({ naechsterLauf: new Date(Date.now() + ms), arbeitetBis: null, ...werte });
const angabenZu = ({ code, text, hilfe }: Pick<DatevFehler, "code" | "text" | "hilfe">): Werte => ({ code, meldung: text, hilfe });

/** DATEV bittet nach 500 um eine Stunde Pause und nennt sonst selbst, wie lange */
const pause = ({ status, warten }: DatevFehler, mal: number) =>
  Math.min(Math.max(warten === null ? (WARTEN[mal - 1] ?? 60) * MINUTE : warten * 1000, status === 500 ? STUNDE : 0), TAG);

/** Sicher nicht bei DATEV: Die Buchungen sind wieder frei */
async function scheitern(zeile: Uebertragung, fehler: Pick<DatevFehler, "code" | "text" | "hilfe">): Promise<null> {
  await withActor(SYSTEM, async (tx) => {
    const geaendert = await tx
      .update(u)
      .set({ status: "fehler", ...angabenZu(fehler), fertigAm: new Date(), arbeitetBis: null })
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning({ id: u.id });
    if (geaendert.length > 0) await gibFrei(tx, zeile.id);
  });
  return null;
}

/** Offen, ob DATEV den Stapel hat: Die Buchungen bleiben vergeben, bis ein Mensch entscheidet */
async function ungewiss(zeile: Uebertragung, text: string): Promise<null> {
  await aendere(zeile, { status: "ungewiss", code: null, hilfe: null, meldung: text, fertigAm: new Date(), arbeitetBis: null });
  return null;
}

const zeitraumVon = ({ monat }: Uebertragung) => `m${Number(monat.slice(5))}`;

async function fertig(zeile: Uebertragung, status: Extract<Uebertragungsstand, "uebertragen" | "teilweise">, meldung: string | null): Promise<null> {
  await withActor(SYSTEM, async (tx) => {
    const geaendert = await tx
      .update(u)
      .set({ status, code: null, hilfe: null, meldung, fertigAm: new Date(), arbeitetBis: null })
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning({ id: u.id });
    if (geaendert.length > 0) await imExportprotokoll(tx, zeile, zeitraumVon(zeile));
  });
  return null;
}

/** Schritt 1: Belege. Erst wenn jeder ankam oder endgültig nicht geht, folgt der Stapel */
async function belegschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const zugang = await zugangVon(zeile.umgebung);
  const pruefung = await pruefeVerbindung(zeile.umgebung, { hoechstensAlt: 7 * TAG });
  const meins = async () => (await aendere(zeile, { arbeitetBis: new Date(Date.now() + FRIST) })) !== null;
  const ausgang = await sendeBelege(zugang, zeile, pruefung, zeitraumVon(zeile), meins);
  if (ausgang.ende === "verloren") return null;
  if (ausgang.ende === "abbruch") return scheitern(zeile, ausgang.fehler);
  if (ausgang.ende === "warten") {
    if (ausgang.fehler.art === "anmeldung") return aendere(zeile, spaeter(MINUTE, angabenZu(ausgang.fehler))).then(() => null);
    return stoerung(zeile, ausgang.fehler, ausgang.etwasGesendet ? 1 : zeile.versuche + 1);
  }
  const dateien = await dateienMitStand(zeile, zeile.jahr, zeitraumVon(zeile), zeile.quellen);
  const werte = {
    belege: dateien.filter((d) => d.zeile?.uebertragungId === zeile.id && d.fertig).length,
    belegeOffen: dateien.filter((d) => !d.fertig).length,
  };
  const gezaehlt = await aendere(zeile, { ...werte, versuche: 0, code: null, meldung: null, hilfe: null });
  return gezaehlt && (zeile.art === "belege" ? fertig(gezaehlt, "uebertragen", null) : friereStapelEin(gezaehlt));
}

/** Sicher nichts angekommen oder ohne Folgen zu wiederholen: warten, nach vielen Störungen aufgeben */
async function stoerung(zeile: Uebertragung, fehler: DatevFehler, mal: number): Promise<null> {
  if (mal > WARTEN.length)
    return scheitern(zeile, { ...fehler, text: "DATEV war über Stunden gestört oder nicht erreichbar. Sende den Monat später noch einmal." });
  await aendere(zeile, spaeter(pause(fehler, mal), { ...angabenZu(fehler), versuche: mal }));
  return null;
}

/** Schritt 2: Der Stapel entsteht einmal und liegt danach unverändert im Speicher; jeder Versuch sendet dieselben Bytes */
async function friereStapelEin(zeile: Uebertragung): Promise<Uebertragung | null> {
  const row = await verbindung(zeile.umgebung);
  const vergeben = await uebergebene(zeile);
  const alle = await buchungenIm(zeile.jahr, zeitraumVon(zeile));
  const buchungen = alle.filter((e) => (zeile.art === "erneut" ? vergeben.has(e.id) : vergeben.get(e.id) === zeile.id)).map((e) => e.id);
  const dateien = await dateienMitStand(zeile, zeile.jahr, zeitraumVon(zeile));
  // Auf ein Bild, das DATEV nie bekommt, zeigt keine Buchung
  const mitBild = dateien.filter((d) => d.zeile?.guid === d.beleg.id && (d.zeile.status === "gesendet" || d.zeile.status === "fehler"));
  const wer = { id: zeile.erstelltVon, role: "inhaber" as const, festhalten: true };
  const stapel = await baueStapel(
    { mandant: zeile.mandant, steuer: row?.steuer ?? "getrennt" },
    zeile.jahr,
    zeitraumVon(zeile),
    buchungen,
    new Set(mitBild.map((d) => d.beleg.id)),
    wer,
  );
  const zuGross = stapel.bookings > MAX_SAETZE || stapel.bytes.byteLength > MAX_STAPEL_BYTES;
  if (zuGross) return scheitern(zeile, { code: "Größe", hilfe: null, text: "Der Monat hat mehr Buchungen, als DATEV in einem Stapel annimmt." });
  return withActor(SYSTEM, async (tx) => {
    const sha256 = await storeFile(stapel.bytes, tx);
    const [neu] = await tx
      .update(u)
      .set({ status: "stapel", sha256, dateiname: stapel.filename, saetze: stapel.bookings, buchungen: buchungen.length })
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning();
    return neu ?? null;
  });
}

/** Schritt 3: übergeben. Der Stand wechselt vor dem Senden; zwei Läufe können ihn nicht beide wechseln */
async function uebergabeschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const zugang = await zugangVon(zeile.umgebung);
  const bytes = new Uint8Array(await loadFile(zeile.sha256!));
  // Ein abgelaufenes Token soll hier auffallen, solange sicher nichts hinausging
  await zugriffstoken(zeile.umgebung);
  const laeuft = await aendere(zeile, { status: "uebergabe", uebergebenAm: new Date(), sendungen: zeile.sendungen + 1, versuche: 0 });
  if (!laeuft) return null;
  const ergebnis = await sendeStapel(zugang, zeile.mandant, { bytes, dateiname: zeile.dateiname!, referenz: zeile.id });
  if (ergebnis.ok) {
    const { weg, warten } = ergebnis.daten;
    const wann = spaeter(Math.max(warten ?? 30, 5) * 1000, { code: null, meldung: null, hilfe: null });
    await aendere(laeuft, weg ? { ...wann, status: "pruefung", auftrag: weg } : wann);
    return null;
  }
  const { fehler } = ergebnis;
  if (fehler.art === "abgelehnt") return scheitern(laeuft, fehler);
  if (fehler.art === "gestoert") {
    await aendere(laeuft, spaeter(Math.max(pause(fehler, 1), 2 * MINUTE), angabenZu(fehler)));
    return null;
  }
  // Gebremst oder ohne Anmeldung: DATEV hat ihn nicht angenommen, er wartet unverändert
  const zurueck = await aendere(laeuft, { status: "stapel", sendungen: zeile.sendungen, uebergebenAm: null });
  if (!zurueck) return null;
  if (fehler.art === "anmeldung") return aendere(zurueck, spaeter(MINUTE, angabenZu(fehler))).then(() => null);
  return stoerung(zurueck, fehler, zeile.versuche + 1);
}

const alter = ({ uebergebenAm }: Uebertragung) => Date.now() - (uebergebenAm?.getTime() ?? 0);

/** Nach einer fehlenden Antwort: Hat DATEV einen Auftrag mit unserer Reference-Id? */
async function suchschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const ergebnis = await sucheAuftraege(await zugangVon(zeile.umgebung), zeile.mandant, zeile.id);
  if (!ergebnis.ok) {
    if (alter(zeile) > TAG)
      return ungewiss(zeile, "DATEV hat auf den Stapel nicht geantwortet und lässt sich nicht fragen. Sieh mit der Kanzlei nach, ob er da ist.");
    await aendere(zeile, spaeter(pause(ergebnis.fehler, 2), angabenZu(ergebnis.fehler)));
    return null;
  }
  const { treffer, ganz } = ergebnis.daten;
  const [auftrag] = treffer;
  if (treffer.length > 1) return ungewiss(zeile, "DATEV hat diesen Stapel zweimal angenommen. Bitte die Kanzlei, einen davon nicht zu verarbeiten.");
  if (auftrag) {
    const weg = `/clients/${zeile.mandant}/extf-files/jobs/${encodeURIComponent(auftrag.id)}`;
    return aendere(zeile, { status: "pruefung", auftrag: weg, code: null, meldung: null, hilfe: null });
  }
  if (alter(zeile) < SUCHEN || (!ganz && alter(zeile) < TAG)) {
    await aendere(zeile, spaeter(10 * MINUTE));
    return null;
  }
  if (ganz && zeile.sendungen < 2) return aendere(zeile, { status: "stapel", code: null, meldung: null, hilfe: null });
  return ungewiss(zeile, "DATEV hat auf den Stapel nicht geantwortet und nennt keinen Auftrag dazu. Sieh mit der Kanzlei nach, ob er da ist.");
}

const abstand = (ms: number) => (ms < 5 * MINUTE ? 30_000 : ms < STUNDE ? 5 * MINUTE : 30 * MINUTE);

/** Schritt 4: Nur „succeeded“ zählt. Alles andere heißt warten, ablehnen oder nachfragen */
async function auftragsschritt(zeile: Uebertragung): Promise<null> {
  const ergebnis = await liesAuftrag(await zugangVon(zeile.umgebung), zeile.auftrag!);
  if (!ergebnis.ok || ergebnis.daten.stand === "laeuft") {
    if (ergebnis.ok || ergebnis.fehler.art !== "anmeldung") {
      if (alter(zeile) > TAG) return ungewiss(zeile, "DATEV hat den Stapel angenommen, ist damit aber nach einem Tag nicht fertig. Sieh mit der Kanzlei nach.");
    }
    const warten = ergebnis.ok ? abstand(alter(zeile)) : pause(ergebnis.fehler, 2);
    await aendere(zeile, spaeter(warten, ergebnis.ok ? { code: null, meldung: null, hilfe: null } : angabenZu(ergebnis.fehler)));
    return null;
  }
  return auftragsende(zeile, ergebnis.daten);
}

function auftragsende(zeile: Uebertragung, { stand, grund, saetze }: Auftrag): Promise<null> {
  if (stand === "abgelehnt") return scheitern(zeile, grund ?? { code: "", text: "DATEV hat den Stapel abgelehnt.", hilfe: null });
  const erwartet = zeile.saetze ?? 0;
  if (saetze === null || saetze >= erwartet) return fertig(zeile, "uebertragen", null);
  return fertig(
    zeile,
    "teilweise",
    `DATEV hat nur ${saetze} von ${erwartet} Buchungssätzen übernommen. Klär mit der Kanzlei, welche fehlen; OpenBuch sendet sie nicht von selbst noch einmal.`,
  );
}

const SCHRITTE: Partial<Record<Uebertragungsstand, (zeile: Uebertragung) => Promise<Uebertragung | null>>> = {
  belege: belegschritt,
  stapel: uebergabeschritt,
  uebergabe: suchschritt,
  pruefung: auftragsschritt,
};

/** Nimmt die älteste fällige Übertragung eines verbundenen Mandanten; jede hat zur gleichen Zeit nur ein Lauf */
const naechste = (): Promise<Uebertragung | null> =>
  withActor(SYSTEM, async (tx) => {
    const v = datevVerbindungen;
    const [faellig] = await tx
      .select({ id: u.id })
      .from(u)
      .innerJoin(v, and(eq(v.id, u.umgebung), eq(v.mandant, u.mandant), isNull(v.entzogenAm)))
      .where(and(isNull(u.fertigAm), lte(u.naechsterLauf, sql`now()`), or(isNull(u.arbeitetBis), lte(u.arbeitetBis, sql`now()`))))
      .orderBy(asc(u.erstelltAm))
      .limit(1)
      .for("update", { of: u, skipLocked: true });
    if (!faellig) return null;
    const [zeile] = await tx
      .update(u)
      .set({ arbeitetBis: new Date(Date.now() + FRIST) })
      .where(eq(u.id, faellig.id))
      .returning();
    return zeile!;
  });

async function bearbeite(erste: Uebertragung): Promise<void> {
  // let: die Übertragung in ihrem jeweils neuen Stand
  let zeile: Uebertragung | null = erste;
  while (zeile) {
    const schritt: ((z: Uebertragung) => Promise<Uebertragung | null>) | undefined = SCHRITTE[zeile.status];
    if (!schritt) return;
    zeile = await schritt(zeile);
  }
}

/** Ein Fehler vor dem Senden: Fehlt die Anmeldung, wartet alles; was OpenBuch selbst nicht kann, endet mit dem Grund */
async function aufgefangen(id: string, error: unknown): Promise<string | null> {
  const [zeile] = await db.select().from(u).where(eq(u.id, id));
  if (!zeile || zeile.fertigAm) return null;
  if (error instanceof NichtVerbunden) {
    await aendere(zeile, spaeter(MINUTE, { meldung: error.message }));
    return null;
  }
  if (error instanceof UserError && zeile.status === "belege") {
    await scheitern(zeile, { code: "", text: error.message, hilfe: null });
    return error.message;
  }
  console.error("Übertragung an DATEV", error);
  await aendere(
    zeile,
    spaeter(10 * MINUTE, { meldung: error instanceof UserError ? error.message : "In OpenBuch ging etwas schief. Die Ursache steht im Server-Log." }),
  );
  return "Übertragung an DATEV: unterbrochen, der nächste Lauf versucht es erneut";
}

/** Jede Minute und gleich nach dem Klick. Ohne Verbindung und ohne offene Übertragung fragt er nur die Datenbank */
export async function runDueDatev(): Promise<{ bearbeitet: number; fehler: string[] }> {
  const fehler: string[] = [];
  const bearbeitet = new Set<string>();
  for (;;) {
    const zeile = await naechste();
    if (!zeile) break;
    bearbeitet.add(zeile.id);
    const grund = await bearbeite(zeile).then(
      () => null,
      (error: unknown) => aufgefangen(zeile.id, error),
    );
    if (grund) fehler.push(grund);
  }
  if (bearbeitet.size > 0) await altesProtokollLoeschen();
  return { bearbeitet: bearbeitet.size, fehler };
}
