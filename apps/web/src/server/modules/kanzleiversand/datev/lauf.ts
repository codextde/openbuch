import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { datevUebertragungen, datevVerbindungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import { UserError } from "../../../errors.ts";
import { mitSicht, VOLLE_SICHT } from "../../../rechte/sicht.ts";
import { loadFile, storeFile } from "../../../storage.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { type Auftrag, liesAuftrag, listeAuftraege, sendeStapel, zugangVon } from "./api.ts";
import { dateienMitStand, sendeBelege, type Uebertragung } from "./belege.ts";
import type { DatevFehler } from "./fehler.ts";
import { NichtVerbunden, SYSTEM, verbindung, zugriffstoken } from "./konto.ts";
import { erkenneWiederherstellung } from "./offene.ts";
import { altesProtokollLoeschen } from "./protokoll.ts";
import { pruefeVerbindung } from "./pruefung.ts";
import { gibFrei, merkeVerweise, uebergebene } from "./stapelbuchungen.ts";
import { baueStapel, buchungenIm, imExportprotokoll, SCHON_DA } from "./uebertragung.ts";

/*
 * Der Hintergrundlauf: Belege → Stapel bauen und einfrieren → in DATEV nachsehen → übergeben → Auftrag abfragen. Jeder Schritt steht vor
 * seiner Wirkung in der Datenbank. Der Stapel geht hinaus, nachdem „uebergabe“ dort steht; fehlt danach die Antwort, auch nach einem
 * Absturz, sucht OpenBuch den Auftrag in DATEV und sendet ein zweites Mal nur am selben Tag und nur, wenn er dort nicht steht. Danach und
 * nach einem eingespielten Backup sendet nichts mehr von selbst, dann entscheidet ein Mensch (entscheidung.ts).
 */

const u = datevUebertragungen;
const MINUTE = 60_000;
const STUNDE = 60 * MINUTE;
const TAG = 24 * STUNDE;
/** So lange gehört eine Übertragung einem Lauf; mit jeder Datei beginnt die Frist neu */
const FRIST = 10 * MINUTE;
/** So lange sucht OpenBuch nach einem Stapel ohne Antwort, bevor „nicht gefunden“ gilt */
const SUCHEN = 30 * MINUTE;
/** Ein Auftrag, der so lange wartet, geht nicht mehr von selbst hinaus */
const LIEGEN = 3 * TAG;
/** So oft nacheinander fragt OpenBuch vergeblich, das dauert fast einen Tag; ein Mensch, der nachsehen lässt, erfährt es nach einer Stunde */
const FRAGEN = { uebergabe: 24, pruefung: 24, suche: 5 } as const;
const NACHSEHEN = "Sieh mit der Kanzlei in DATEV nach, ob er da ist.";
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

/** Ging der Stapel schon einmal ohne Antwort hinaus, sagt auch eine Ablehnung nicht, ob der erste Versuch ankam */
const aufgeben = (zeile: Uebertragung, fehler: Pick<DatevFehler, "code" | "text" | "hilfe">): Promise<null> =>
  zeile.sendungen > 0 ? ungewiss(zeile, `${fehler.text} Ein früherer Versuch blieb ohne Antwort. ${NACHSEHEN}`) : scheitern(zeile, fehler);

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
    return aufgeben(zeile, { ...fehler, text: "DATEV war über Stunden gestört oder nicht erreichbar. Sende den Monat später noch einmal." });
  await aendere(zeile, spaeter(pause(fehler, mal), { ...angabenZu(fehler), versuche: mal }));
  return null;
}

/** Schritt 2: Der Stapel entsteht einmal und liegt danach unverändert im Speicher; jeder Versuch sendet dieselben Bytes */
async function friereStapelEin(zeile: Uebertragung): Promise<Uebertragung | null> {
  const row = await verbindung(zeile.umgebung);
  const vergeben = await uebergebene(zeile);
  const alle = await buchungenIm(zeile.jahr, zeitraumVon(zeile));
  const eigene = alle.filter((e) => vergeben.get(e.id)?.uebertragungId === zeile.id);
  const buchungen = eigene.map((e) => e.id);
  const dateien = await dateienMitStand(zeile, zeile.jahr, zeitraumVon(zeile));
  // Auf ein Bild, das DATEV nie bekommt, zeigt keine Buchung
  const mitBild = new Set(
    dateien.filter((d) => d.zeile?.guid === d.beleg.id && (d.zeile.status === "gesendet" || d.zeile.status === "fehler")).map((d) => d.beleg.id),
  );
  const wer = { id: zeile.erstelltVon, role: "inhaber" as const, festhalten: true };
  const stapel = await baueStapel({ mandant: zeile.mandant, steuer: row?.steuer ?? "getrennt" }, zeile.jahr, zeitraumVon(zeile), buchungen, mitBild, wer);
  const zuGross = stapel.bookings > MAX_SAETZE || stapel.bytes.byteLength > MAX_STAPEL_BYTES;
  if (zuGross) return scheitern(zeile, { code: "Größe", hilfe: null, text: "Der Monat hat mehr Buchungen, als DATEV in einem Stapel annimmt." });
  return withActor(SYSTEM, async (tx) => {
    const sha256 = await storeFile(stapel.bytes, tx);
    const verweist = eigene.filter((e) => belegbildQuellen([e]).some((q) => mitBild.has(q.id)));
    await merkeVerweise(
      tx,
      zeile.id,
      verweist.map((e) => e.id),
    );
    const [neu] = await tx
      .update(u)
      .set({ status: "stapel", sha256, dateiname: stapel.filename, saetze: stapel.bookings, buchungen: buchungen.length })
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning();
    return neu ?? null;
  });
}

const auftragsweg = ({ mandant }: Uebertragung, { id }: Auftrag) => `/clients/${mandant}/extf-files/jobs/${encodeURIComponent(id)}`;
const gefunden = (zeile: Uebertragung, auftrag: Auftrag): Werte => ({
  ...{ status: "pruefung", auftrag: auftragsweg(zeile, auftrag), uebergebenAm: zeile.uebergebenAm ?? auftrag.am ?? new Date() },
  ...{ code: null, meldung: null, hilfe: null, versuche: 0 },
});

/** Hat DATEV für diesen Monat schon einen Stapel, von dem hier nichts steht oder den jemand als nicht angekommen vermerkt hat? */
async function fremderStapel(zeile: Uebertragung, auftraege: readonly Auftrag[]): Promise<boolean> {
  const gleiche = auftraege.filter((a) => a.dateiname === zeile.dateiname && a.referenz !== zeile.id && a.stand !== "abgelehnt");
  if (gleiche.length === 0) return false;
  const bekannte = await db
    .select({ id: u.id, status: u.status, bestaetigt: u.bestaetigt, erstelltAm: u.erstelltAm })
    .from(u)
    .where(and(eq(u.umgebung, zeile.umgebung), eq(u.mandant, zeile.mandant), eq(u.monat, zeile.monat)));
  const geklaert = new Set(bekannte.filter((b) => b.status !== "fehler").map((b) => b.id));
  // Was DATEV vor der letzten Bestätigung bekam, galt sie mit
  const bestaetigt = Math.max(0, ...bekannte.filter((b) => b.bestaetigt).map((b) => b.erstelltAm.getTime()));
  return gleiche.some((a) => !geklaert.has(a.referenz) && (a.am === null ? bestaetigt === 0 : a.am.getTime() > bestaetigt));
}

/**
 * Schritt 3: nachsehen, dann übergeben. Nach einem zurückgesetzten Server weiß OpenBuch nicht, was es schon gesendet hat, DATEV schon.
 * Der Stand wechselt vor dem Senden; zwei Läufe können ihn nicht beide wechseln.
 */
async function uebergabeschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const zugang = await zugangVon(zeile.umgebung);
  const liste = await listeAuftraege(zugang, zeile.mandant);
  if (!liste.ok) return spaeterUebergeben(zeile, liste.fehler);
  const eigener = liste.daten.auftraege.find((a) => a.referenz === zeile.id);
  if (eigener) return aendere(zeile, gefunden(zeile, eigener));
  if (await fremderStapel(zeile, liste.daten.auftraege))
    return aufgeben(zeile, {
      ...{ code: SCHON_DA, hilfe: null },
      text: "In DATEV liegt für diesen Monat schon ein Stapel von OpenBuch, der hier nicht als angekommen steht. OpenBuch hat deshalb nicht gesendet.",
    });
  const bytes = new Uint8Array(await loadFile(zeile.sha256!));
  // Ein abgelaufenes Token soll hier auffallen, solange sicher nichts hinausging
  await zugriffstoken(zeile.umgebung);
  const laeuft = await aendere(zeile, { status: "uebergabe", uebergebenAm: new Date(), sendungen: zeile.sendungen + 1, versuche: 0 });
  if (!laeuft) return null;
  const ergebnis = await sendeStapel(zugang, zeile.mandant, { bytes, dateiname: zeile.dateiname!, referenz: zeile.id });
  if (ergebnis.ok) {
    const { weg, warten } = ergebnis.daten;
    const wann = spaeter(Math.max(warten ?? 30, 5) * 1000, { code: null, meldung: null, hilfe: null });
    // Angenommen: Ohne Adresse des Auftrags sucht OpenBuch ihn, noch einmal senden darf es nicht
    await aendere(
      laeuft,
      weg
        ? { ...wann, status: "pruefung", auftrag: weg }
        : { ...wann, status: "suche", meldung: "DATEV hat den Stapel angenommen, aber keinen Auftrag genannt." },
    );
    return null;
  }
  const { fehler } = ergebnis;
  // Ein Konflikt heißt nicht „abgelehnt“: DATEV kann den Stapel schon haben
  if (fehler.status === 409) {
    await aendere(laeuft, spaeter(2 * MINUTE, { status: "suche", code: null, hilfe: fehler.hilfe, meldung: "DATEV meldet, dass es diesen Stapel schon hat." }));
    return null;
  }
  if (fehler.art === "abgelehnt") return zeile.sendungen > 0 ? aufgeben(laeuft, fehler) : scheitern(laeuft, fehler);
  if (fehler.art === "gestoert") {
    await aendere(laeuft, spaeter(Math.max(pause(fehler, 1), 2 * MINUTE), angabenZu(fehler)));
    return null;
  }
  // Gebremst oder ohne Anmeldung: DATEV hat ihn nicht angenommen, er wartet unverändert
  const zurueck = await aendere(laeuft, { status: "stapel", sendungen: zeile.sendungen, uebergebenAm: zeile.uebergebenAm });
  return zurueck && spaeterUebergeben({ ...zurueck, versuche: zeile.versuche }, fehler);
}

async function spaeterUebergeben(zeile: Uebertragung, fehler: DatevFehler): Promise<null> {
  if (fehler.art !== "anmeldung") return stoerung(zeile, fehler, zeile.versuche + 1);
  await aendere(zeile, spaeter(MINUTE, angabenZu(fehler)));
  return null;
}

const alter = ({ uebergebenAm }: Uebertragung) => Date.now() - (uebergebenAm?.getTime() ?? 0);

/** Bei `suche` steht in der Meldung, warum OpenBuch nur nachsieht; sie bleibt, bis es etwas weiß */
const grundVon = ({ status, meldung }: Uebertragung) => (status === "suche" && meldung ? `${meldung} ` : "");

/** DATEV ließ sich nicht fragen. Das sagt nichts über den Stapel; erst nach vielen Versuchen entscheidet ein Mensch */
async function spaeterFragen(zeile: Uebertragung & { status: keyof typeof FRAGEN }, fehler: DatevFehler): Promise<null> {
  const angaben = zeile.status === "suche" ? {} : angabenZu(fehler);
  if (fehler.art === "anmeldung") return aendere(zeile, spaeter(MINUTE, angaben)).then(() => null);
  const versuche = zeile.versuche + 1;
  if (versuche >= FRAGEN[zeile.status]) return ungewiss(zeile, `${grundVon(zeile)}DATEV lässt sich nicht nach dem Stapel fragen. ${NACHSEHEN}`);
  return aendere(zeile, spaeter(pause(fehler, versuche), { ...angaben, versuche })).then(() => null);
}

/** Fehlt die Antwort: Hat DATEV einen Auftrag mit unserer Reference-Id? Bei `suche` bleibt es beim Nachsehen */
async function suchschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const status = zeile.status === "suche" ? "suche" : "uebergabe";
  const ergebnis = await listeAuftraege(await zugangVon(zeile.umgebung), zeile.mandant);
  if (!ergebnis.ok) return spaeterFragen({ ...zeile, status }, ergebnis.fehler);
  const { auftraege, ganz } = ergebnis.daten;
  const treffer = auftraege.filter((a) => a.referenz === zeile.id);
  if (treffer.length > 1) return ungewiss(zeile, "DATEV hat diesen Stapel zweimal angenommen. Bitte die Kanzlei, einen davon nicht zu verarbeiten.");
  if (treffer[0]) return aendere(zeile, gefunden(zeile, treffer[0]));
  if (alter(zeile) < SUCHEN || (!ganz && alter(zeile) < TAG)) {
    await aendere(zeile, spaeter(10 * MINUTE, { versuche: 0 }));
    return null;
  }
  if (status === "uebergabe" && ganz && zeile.sendungen < 2 && alter(zeile) < TAG)
    return aendere(zeile, { status: "stapel", code: null, meldung: null, hilfe: null, versuche: 0 });
  const grund = status === "suche" ? grundVon(zeile) : "DATEV hat auf den Stapel nicht geantwortet. ";
  return ungewiss(zeile, `${grund}DATEV nennt keinen Auftrag dazu. ${NACHSEHEN}`);
}

const abstand = (ms: number) => (ms < 5 * MINUTE ? 30_000 : ms < STUNDE ? 5 * MINUTE : 30 * MINUTE);

/** Schritt 4: Nur „succeeded“ zählt. Alles andere heißt warten, ablehnen oder nachfragen */
async function auftragsschritt(zeile: Uebertragung): Promise<null> {
  const ergebnis = await liesAuftrag(await zugangVon(zeile.umgebung), zeile.auftrag!);
  if (!ergebnis.ok) return spaeterFragen({ ...zeile, status: "pruefung" }, ergebnis.fehler);
  if (ergebnis.daten.stand !== "laeuft") return auftragsende(zeile, ergebnis.daten);
  if (alter(zeile) > TAG) return ungewiss(zeile, "DATEV hat den Stapel angenommen, ist damit aber nach mehr als einem Tag nicht fertig. Frag die Kanzlei.");
  await aendere(zeile, spaeter(abstand(alter(zeile)), { code: null, meldung: null, hilfe: null, versuche: 0 }));
  return null;
}

function auftragsende(zeile: Uebertragung, { stand, grund, saetze }: Auftrag): Promise<null> {
  if (stand === "abgelehnt") {
    if (saetze)
      return ungewiss(zeile, `DATEV hat den Stapel abgelehnt, nennt aber ${saetze} übernommene Buchungssätze. Sieh mit der Kanzlei nach, ob sie da sind.`);
    return scheitern(zeile, grund ?? { code: "", text: "DATEV hat den Stapel abgelehnt.", hilfe: null });
  }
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
  suche: suchschritt,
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

const zuLange = (zeile: Uebertragung) =>
  (zeile.status === "belege" || zeile.status === "stapel") &&
  zeile.art !== "belege" &&
  (Date.now() - zeile.erstelltAm.getTime() > LIEGEN || (zeile.uebergebenAm !== null && alter(zeile) > TAG));

/** Was tagelang lag, sendet OpenBuch nicht mehr von selbst: Ob der Stand noch stimmt, etwa auf einem zurückgesetzten Server, ist offen */
const zumNachsehen = (zeile: Uebertragung) =>
  aendere(zeile, { status: "suche", code: null, hilfe: null, versuche: 0, meldung: "Der Auftrag lag zu lange, OpenBuch sendet ihn nicht mehr von selbst." });

async function bearbeite(erste: Uebertragung): Promise<void> {
  // let: die Übertragung in ihrem jeweils neuen Stand
  let zeile: Uebertragung | null = zuLange(erste) ? await zumNachsehen(erste) : erste;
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
  const mitMeldung = (meldung: string) => (zeile.status === "suche" ? {} : { meldung });
  if (error instanceof NichtVerbunden) {
    await aendere(zeile, spaeter(MINUTE, mitMeldung(error.message)));
    return null;
  }
  if (error instanceof UserError && zeile.status === "belege") {
    await scheitern(zeile, { code: "", text: error.message, hilfe: null });
    return error.message;
  }
  console.error("Übertragung an DATEV", error);
  await aendere(
    zeile,
    spaeter(10 * MINUTE, mitMeldung(error instanceof UserError ? error.message : "In OpenBuch ging etwas schief. Die Ursache steht im Server-Log.")),
  );
  return "Übertragung an DATEV: unterbrochen, der nächste Lauf versucht es erneut";
}

/**
 * Jede Minute und gleich nach dem Klick. Ohne Verbindung fragt er nur die Datenbank. Immer mit voller Sicht: Nach einem Klick liefe er
 * sonst mit den Rechten dieser Person, und Buchungstexte für die Kanzlei hingen daran, wer geklickt hat.
 */
export const runDueDatev = (): Promise<{ bearbeitet: number; fehler: string[] }> =>
  mitSicht(VOLLE_SICHT, async () => {
    await altesProtokollLoeschen();
    await erkenneWiederherstellung();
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
    return { bearbeitet: bearbeitet.size, fehler };
  });
