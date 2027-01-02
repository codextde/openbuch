import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { formatDateTime } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { datevUebertragungen, datevVerbindungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import { UserError } from "../../../errors.ts";
import { mitSicht, VOLLE_SICHT } from "../../../rechte/sicht.ts";
import { loadFile, storeFile } from "../../../storage.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { type Auftrag, liesAuftrag, listeAuftraege, sendeStapel, zugangVon } from "./api.ts";
import { aendere, auftragsende, gesendetAm, type Grund, mitDenselben, scheitern, spaeter, ungewiss } from "./ausgang.ts";
import { dateienMitStand, sendeBelege, type Uebertragung } from "./belege.ts";
import type { DatevFehler } from "./fehler.ts";
import { NichtVerbunden, SYSTEM, verbindung, zugriffstoken } from "./konto.ts";
import { siehNach } from "./nachschau.ts";
import { beendeOffene, fuehrtBuchSeit } from "./offene.ts";
import { altesProtokollLoeschen } from "./protokoll.ts";
import { pruefeVerbindung } from "./pruefung.ts";
import { buchungenVon, merkeVerweise } from "./stapelbuchungen.ts";
import { baueStapel, buchungenIm, zeitraumVon } from "./uebertragung.ts";

/*
 * Der Hintergrundlauf: Belege → Stapel bauen und einfrieren → in DATEV nachsehen → übergeben → Auftrag abfragen. Jeder Schritt steht vor
 * seiner Wirkung in der Datenbank. Ein Stapel geht höchstens einmal hinaus, nachdem „uebergabe“ dort steht; fehlt danach die Antwort, auch
 * nach einem Absturz, sucht OpenBuch den Auftrag nur noch. Ein zweites Mal sendet allein ein Mensch, mit einer neuen Übertragung.
 */

const u = datevUebertragungen;
const MINUTE = 60_000;
const STUNDE = 60 * MINUTE;
const TAG = 24 * STUNDE;
/** So lange gehört eine Übertragung einem Lauf; mit jeder Datei beginnt die Frist neu */
const FRIST = 10 * MINUTE;
/** So lange sucht OpenBuch nach einem Stapel ohne Antwort, bevor ein Mensch nachsehen soll */
const SUCHEN = 30 * MINUTE;
/** Ein Auftrag, der so lange wartet, geht nicht mehr von selbst hinaus */
const LIEGEN = 3 * TAG;
/** So oft nacheinander fragt OpenBuch vergeblich nach dem Auftrag, das dauert fast einen Tag */
const FRAGEN = 24;
const NACHSEHEN = "Sieh mit der Kanzlei in DATEV nach, ob er da ist.";
const WARTEN = [1, 5, 15, 30, 60, 60, 60];
/** Mehr nimmt DATEV je Stapel nicht an */
const MAX_SAETZE = 99_999;
const MAX_STAPEL_BYTES = 50 * 1024 * 1024;

const angabenZu = ({ code, text, hilfe }: Grund) => ({ code, meldung: text, hilfe });
const OHNE_MELDUNG = { code: null, meldung: null, hilfe: null, versuche: 0 };

/** DATEV bittet nach 500 um eine Stunde Pause und nennt sonst selbst, wie lange */
const pause = ({ status, warten }: DatevFehler, mal: number) =>
  Math.min(Math.max(warten === null ? (WARTEN[mal - 1] ?? 60) * MINUTE : warten * 1000, status === 500 ? STUNDE : 0), TAG);

const belegeFertig = (zeile: Uebertragung) => aendere(zeile, { status: "uebertragen", fertigAm: new Date(), arbeitetBis: null }).then(() => null);

/** Schritt 1: Belege. Erst wenn jeder ankam oder endgültig nicht geht, folgt der Stapel */
async function belegschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const zugang = await zugangVon(zeile.umgebung);
  const pruefung = await pruefeVerbindung(zeile.umgebung, { hoechstensAlt: 7 * TAG });
  const meins = async () => (await aendere(zeile, { arbeitetBis: new Date(Date.now() + FRIST) })) !== null;
  const ausgang = await sendeBelege(zugang, zeile, pruefung, zeitraumVon(zeile), meins);
  if (ausgang.ende === "verloren") return null;
  if (ausgang.ende === "abbruch") return scheitern(zeile, ausgang.fehler);
  if (ausgang.ende === "warten") return nochNicht(zeile, ausgang.fehler, ausgang.etwasGesendet ? 1 : zeile.versuche + 1);
  const dateien = await dateienMitStand(zeile, zeile.jahr, zeitraumVon(zeile), zeile.quellen);
  const werte = {
    belege: dateien.filter((d) => d.zeile?.uebertragungId === zeile.id && d.fertig).length,
    belegeOffen: dateien.filter((d) => !d.fertig).length,
  };
  const gezaehlt = await aendere(zeile, { ...werte, versuche: 0, code: null, meldung: null, hilfe: null });
  return gezaehlt && (zeile.art === "belege" ? belegeFertig(gezaehlt) : friereStapelEin(gezaehlt));
}

/** Es ging sicher noch nichts hinaus: Wer nicht darf, erfährt es sofort; sonst warten und nach vielen Störungen aufgeben */
async function nochNicht(zeile: Uebertragung, fehler: DatevFehler, mal = zeile.versuche + 1): Promise<null> {
  if (fehler.art === "abgelehnt") return scheitern(zeile, fehler);
  if (fehler.art !== "anmeldung" && mal > WARTEN.length)
    return scheitern(zeile, { ...fehler, text: "DATEV war über Stunden gestört oder nicht erreichbar. Sende den Monat später noch einmal." });
  const werte = fehler.art === "anmeldung" ? spaeter(MINUTE) : spaeter(pause(fehler, mal), { versuche: mal });
  await aendere(zeile, { ...werte, ...angabenZu(fehler) });
  return null;
}

/** Schritt 2: Der Stapel entsteht einmal und liegt danach unverändert im Speicher; jeder Versuch sendet dieselben Bytes */
async function friereStapelEin(zeile: Uebertragung): Promise<Uebertragung | null> {
  const row = await verbindung(zeile.umgebung);
  const drin = await buchungenVon(zeile.id);
  const eigene = (await buchungenIm(zeile.jahr, zeitraumVon(zeile))).filter((e) => drin.has(e.id));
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
const gefunden = (zeile: Uebertragung, auftrag: Auftrag) => ({
  ...OHNE_MELDUNG,
  ...{ status: "pruefung" as const, auftrag: auftragsweg(zeile, auftrag), uebergebenAm: zeile.uebergebenAm ?? auftrag.am ?? new Date() },
});

/** So steht in `fremde`, dass DATEV nicht alle Aufträge genannt hat */
const LISTE_UNVOLLSTAENDIG = "Liste unvollständig";

/** Seit der Beauftragung aufgetaucht: Da waren alle früheren mit diesen Buchungen ersetzt oder galten als nicht angekommen */
async function dochAngekommen(zeile: Uebertragung): Promise<string | null> {
  const [da] = await mitDenselben(db, zeile, ["uebertragen", "bestaetigt", "ungewiss"]);
  return da ? `Inzwischen hat DATEV den Stapel vom ${gesendetAm(da)} doch. OpenBuch hat deshalb nicht noch einmal gesendet.` : null;
}

/**
 * Was in DATEV gegen diesen Stapel spricht, weil es niemand wusste, als er beauftragt wurde: ein Auftrag für den Monat, der hier nicht
 * steht, oder ein früherer, dessen Ausgang offen war. Ein fehlender Dateiname kann jeder Monat sein. Was schon einmal der Grund war,
 * hat die nächste Übertragung mit bestätigt.
 */
async function unerwartet(zeile: Uebertragung, { auftraege, ganz }: { auftraege: readonly Auftrag[]; ganz: boolean }) {
  const unsere = await db
    .select({ id: u.id, monat: u.monat, nachsehenBis: u.nachsehenBis, fremde: u.fremde })
    .from(u)
    .where(and(eq(u.umgebung, zeile.umgebung), eq(u.mandant, zeile.mandant)));
  const dagegen = auftraege.filter(({ referenz, dateiname, stand }) => {
    const bekannt = unsere.find((z) => z.id === referenz);
    if (stand === "abgelehnt" || referenz === zeile.id) return false;
    return bekannt ? bekannt.monat === zeile.monat && bekannt.nachsehenBis !== null : dateiname === zeile.dateiname || dateiname === "";
  });
  const bestaetigt = new Set(zeile.bestaetigt ? unsere.filter((z) => z.monat === zeile.monat).flatMap((z) => z.fremde) : []);
  const fremde = [...dagegen.map((a) => a.id), ...(ganz ? [] : [LISTE_UNVOLLSTAENDIG])];
  const neu = new Set(fremde.filter((id) => !bestaetigt.has(id)));
  if (neu.size === 0) return null;
  const genannt = dagegen.find((a) => neu.has(a.id));
  const am = genannt?.am ? ` vom ${formatDateTime(genannt.am)}` : "";
  const text = !genannt
    ? "DATEV nennt nicht alle Aufträge. OpenBuch kann nicht prüfen, ob dort schon ein Stapel für diesen Monat liegt, und hat nicht gesendet."
    : genannt.dateiname === ""
      ? `In DATEV liegt ein Stapel${am} ohne Dateinamen. OpenBuch kann nicht prüfen, ob er zu diesem Monat gehört, und hat nicht gesendet.`
      : `In DATEV liegt für diesen Monat schon ein Stapel${am}, von dem OpenBuch nichts wusste. Es hat deshalb nicht gesendet.`;
  return { fremde, text, unsere: unsere.filter((z) => dagegen.some((a) => a.referenz === z.id)).map((z) => z.id) };
}

/** Schritt 3: nachsehen, dann übergeben. Der Stand wechselt vor dem Senden; zwei Läufe können ihn nicht beide wechseln */
async function uebergabeschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const zugang = await zugangVon(zeile.umgebung);
  const liste = await listeAuftraege(zugang, zeile.mandant);
  if (!liste.ok) return nochNicht(zeile, liste.fehler);
  const eigener = liste.daten.auftraege.find((a) => a.referenz === zeile.id);
  if (eigener) return aendere(zeile, gefunden(zeile, eigener));
  const inzwischen = await dochAngekommen(zeile);
  if (inzwischen) return scheitern(zeile, { code: null, hilfe: null, text: inzwischen });
  const grund = await unerwartet(zeile, liste.daten);
  if (grund) {
    await scheitern(zeile, { code: null, hilfe: null, text: grund.text }, { fremde: grund.fremde });
    // Der frühere ist doch da: Seinen Ausgang holt gleich dieser Lauf
    if (grund.unsere.length > 0) await withActor(SYSTEM, (tx) => tx.update(u).set({ naechsterLauf: new Date() }).where(inArray(u.id, grund.unsere)));
    return null;
  }
  const bytes = new Uint8Array(await loadFile(zeile.sha256!));
  // Ein abgelaufenes Token soll hier auffallen, solange sicher nichts hinausging
  await zugriffstoken(zeile.umgebung);
  const laeuft = await aendere(zeile, { ...OHNE_MELDUNG, status: "uebergabe", uebergebenAm: new Date() });
  if (!laeuft) return null;
  const ergebnis = await sendeStapel(zugang, zeile.mandant, { bytes, dateiname: zeile.dateiname!, referenz: zeile.id });
  if (ergebnis.ok) {
    const { weg, warten } = ergebnis.daten;
    const wann = spaeter(Math.max(warten ?? 30, 5) * 1000);
    await aendere(
      laeuft,
      weg ? { ...wann, status: "pruefung", auftrag: weg } : { ...wann, meldung: "DATEV hat den Stapel angenommen, aber keinen Auftrag genannt." },
    );
    return null;
  }
  const { fehler } = ergebnis;
  // Ein Konflikt heißt nicht „abgelehnt“: DATEV kann den Stapel schon haben
  if (fehler.art === "gestoert" || fehler.status === 409) {
    const meldung = fehler.status === 409 ? "DATEV meldet, dass es diesen Stapel schon hat." : fehler.text;
    await aendere(laeuft, spaeter(Math.max(pause(fehler, 1), 2 * MINUTE), { ...angabenZu(fehler), meldung }));
    return null;
  }
  if (fehler.art === "abgelehnt") return scheitern(laeuft, fehler);
  // Gebremst oder ohne Anmeldung: DATEV hat ihn nicht angenommen, er wartet unverändert
  const zurueck = await aendere(laeuft, { status: "stapel", uebergebenAm: null });
  return zurueck && nochNicht({ ...zurueck, versuche: zeile.versuche }, fehler);
}

const alter = ({ uebergebenAm, erstelltAm }: Uebertragung) => Date.now() - (uebergebenAm ?? erstelltAm).getTime();

/** DATEV ließ sich nicht fragen. Das sagt nichts über den Stapel; wer nicht fragen darf oder es oft versucht hat, muss selbst nachsehen */
async function spaeterFragen(zeile: Uebertragung, fehler: DatevFehler): Promise<null> {
  if (fehler.art === "abgelehnt") return ungewiss(zeile, `${fehler.text} OpenBuch kann nicht prüfen, ob der Stapel angekommen ist. ${NACHSEHEN}`);
  const versuche = zeile.versuche + 1;
  if (fehler.art === "anmeldung") await aendere(zeile, spaeter(MINUTE, angabenZu(fehler)));
  else if (versuche >= FRAGEN)
    await ungewiss(zeile, `DATEV lässt sich nicht nach dem Stapel fragen. OpenBuch kann nicht prüfen, ob er angekommen ist. ${NACHSEHEN}`);
  else await aendere(zeile, spaeter(pause(fehler, versuche), { ...angabenZu(fehler), versuche }));
  return null;
}

/** Fehlt die Antwort: Hat DATEV einen Auftrag mit unserer Kennung? Senden darf dieser Schritt nie */
async function suchschritt(zeile: Uebertragung): Promise<Uebertragung | null> {
  const ergebnis = await listeAuftraege(await zugangVon(zeile.umgebung), zeile.mandant);
  if (!ergebnis.ok) return spaeterFragen(zeile, ergebnis.fehler);
  const auftrag = ergebnis.daten.auftraege.find((a) => a.referenz === zeile.id);
  if (auftrag) return aendere(zeile, gefunden(zeile, auftrag));
  if (alter(zeile) < SUCHEN) return aendere(zeile, spaeter(10 * MINUTE, { versuche: 0 })).then(() => null);
  return ungewiss(zeile, `DATEV hat auf den Stapel nicht klar geantwortet und nennt keinen Auftrag dazu. ${NACHSEHEN}`);
}

const abstand = (ms: number) => (ms < 5 * MINUTE ? 30_000 : ms < STUNDE ? 5 * MINUTE : 30 * MINUTE);

/** Schritt 4: fragen, bis DATEV fertig ist */
async function auftragsschritt(zeile: Uebertragung): Promise<null> {
  const ergebnis = await liesAuftrag(await zugangVon(zeile.umgebung), zeile.auftrag!);
  if (!ergebnis.ok) {
    const { fehler } = ergebnis;
    return spaeterFragen(zeile, fehler.status === 404 ? { ...fehler, text: "DATEV nennt den Auftrag nicht mehr." } : fehler);
  }
  if (ergebnis.daten.stand !== "laeuft") return auftragsende(zeile, ergebnis.daten);
  if (alter(zeile) > TAG) return ungewiss(zeile, "DATEV hat den Stapel angenommen, ist damit aber nach mehr als einem Tag nicht fertig. Frag die Kanzlei.");
  return aendere(zeile, { ...spaeter(abstand(alter(zeile))), ...OHNE_MELDUNG }).then(() => null);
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
    const offen = or(isNull(u.fertigAm), gt(u.nachsehenBis, sql`now()`));
    const [faellig] = await tx
      .select({ id: u.id })
      .from(u)
      .innerJoin(v, and(eq(v.id, u.umgebung), eq(v.mandant, u.mandant), isNull(v.entzogenAm)))
      .where(and(offen, lte(u.naechsterLauf, sql`now()`), or(isNull(u.arbeitetBis), lte(u.arbeitetBis, sql`now()`))))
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

/** Was tagelang lag, geht nicht mehr von selbst hinaus: Ob der eigene Stand noch stimmt, etwa auf einem zurückgesetzten Server, ist offen */
const zuLange = (zeile: Uebertragung) =>
  (zeile.status === "belege" || zeile.status === "stapel") && zeile.art !== "belege" && Date.now() - zeile.erstelltAm.getTime() > LIEGEN;
const LAG = "Der Auftrag wartete länger als drei Tage, OpenBuch sendet ihn nicht mehr von selbst.";

async function bearbeite(erste: Uebertragung): Promise<void> {
  if (erste.fertigAm) return void (await siehNach(erste));
  if (zuLange(erste)) return withActor(SYSTEM, (tx) => beendeOffene(tx, eq(u.id, erste.id), LAG, new Date(), true));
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
  if (!zeile) return null;
  // Beim Nachsehen bleibt die Meldung, derentwegen ein Mensch entscheidet
  const mitMeldung = (meldung: string) => (zeile.fertigAm ? {} : { meldung });
  if (error instanceof NichtVerbunden) {
    await aendere(zeile, spaeter(MINUTE, mitMeldung(error.message)));
    return null;
  }
  if (error instanceof UserError && zeile.status === "belege") {
    await scheitern(zeile, { code: null, text: error.message, hilfe: null });
    return error.message;
  }
  console.error("Übertragung an DATEV", error);
  const text = error instanceof UserError ? error.message : "In OpenBuch ging etwas schief. Die Ursache steht im Server-Log.";
  await aendere(zeile, spaeter(10 * MINUTE, mitMeldung(text)));
  return "Übertragung an DATEV: unterbrochen, der nächste Lauf versucht es erneut";
}

/**
 * Jede Minute und gleich nach dem Klick. Ohne Verbindung fragt er nur die Datenbank. Immer mit voller Sicht: Nach einem Klick liefe er
 * sonst mit den Rechten dieser Person, und Buchungstexte für die Kanzlei hingen daran, wer geklickt hat.
 */
export const runDueDatev = (): Promise<{ bearbeitet: number; fehler: string[] }> =>
  mitSicht(VOLLE_SICHT, async () => {
    await altesProtokollLoeschen();
    await fuehrtBuchSeit();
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
