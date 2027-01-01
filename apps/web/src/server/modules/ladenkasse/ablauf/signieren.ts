import { type TseSignatur } from "@haben/core";
import { withActor } from "../../../db/actor.ts";
import type { Tx } from "../../../db/index.ts";
import { ladenkasseAusfaelle, ladenkasseAusfallEnden, ladenkasseTseSchritte } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { type Pruefergebnis, pruefeSignatur } from "../signatur/pruefen.ts";
import { type TseEnde, TseError, type TseStart, type TseVorgang } from "../tse/schnittstelle.ts";
import { type TseRow, verbindungZu } from "../tse/verbinden.ts";
import { gelungenerSchritt, type KasseRow, offenerAusfall, type SchrittRow, type VorgangRow } from "./lesen.ts";

/*
 * Aufrufe der TSE mit Zeitgrenze und Protokoll. Jeder Verkauf fragt die TSE selbst, auch wenn sie eben noch ausgefallen
 * war. Ein Ausfall entsteht nur hier, aus einem gescheiterten Aufruf, und endet mit dem nächsten gelungenen (AEAO zu
 * § 146a, Nr. 1.14); von Hand lässt er sich weder beginnen noch beenden.
 */

/** Länger wartet kein Kunde; danach geht der Verkauf mit dem Hinweis auf den Ausfall weiter */
const GRENZE = 5_000;
/** Während eines Ausfalls kürzer, damit die Schlange nicht bei jedem Verkauf steht */
const GRENZE_IM_AUSFALL = 2_000;

export interface Signaturumgebung {
  actor: string;
  kasse: KasseRow;
  tse: TseRow;
  vorgang: VorgangRow;
}

const pause = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));

/** Wiederholt, solange die TSE es für aussichtsreich hält und die Zeit reicht */
async function mitGrenze<T>(grenze: number, aufruf: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(grenze);
  const ende = Date.now() + grenze;
  const versuch = async (): Promise<T> => {
    try {
      return await aufruf(signal);
    } catch (error) {
      if (!(error instanceof TseError) || !error.wiederholen || Date.now() + error.warten >= ende) throw error;
      await pause(error.warten);
      return versuch();
    }
  };
  return versuch();
}

/** Hält den Ausfall fest: Der erste gescheiterte Aufruf beginnt ihn, der nächste gelungene beendet ihn */
async function merkeAusfall(tx: Tx, schritt: SchrittRow): Promise<void> {
  const offen = await offenerAusfall(schritt.tseId, tx);
  if (schritt.gelungen && offen) await tx.insert(ladenkasseAusfallEnden).values({ ausfallId: offen.id, schrittId: schritt.id, ende: schritt.beendetAm });
  if (!schritt.gelungen && !offen)
    await tx.insert(ladenkasseAusfaelle).values({ tseId: schritt.tseId, schrittId: schritt.id, beginn: schritt.begonnenAm, grund: schritt.fehler });
}

async function schreibeSchritt(actor: string, werte: typeof ladenkasseTseSchritte.$inferInsert): Promise<SchrittRow> {
  return withActor(actor, async (tx) => {
    const [row] = await tx.insert(ladenkasseTseSchritte).values(werte).returning();
    await merkeAusfall(tx, row!);
    return row!;
  });
}

async function rufe<T extends TseStart>(
  { actor, kasse, tse, vorgang }: Signaturumgebung,
  schritt: SchrittRow["schritt"],
  aufruf: (v: TseVorgang, signal: AbortSignal) => Promise<T>,
  felder: (antwort: T) => Partial<typeof ladenkasseTseSchritte.$inferInsert>,
): Promise<SchrittRow> {
  const grenze = (await offenerAusfall(tse.id)) ? GRENZE_IM_AUSFALL : GRENZE;
  const begonnenAm = new Date();
  const gemeinsam = { vorgangId: vorgang.id, tseId: tse.id, schritt, begonnenAm };
  try {
    const antwort = await mitGrenze(grenze, (signal) => aufruf({ id: vorgang.id, kasseId: kasse.tseKennung, seriennummer: kasse.seriennummer }, signal));
    return await schreibeSchritt(actor, { ...gemeinsam, gelungen: true, beendetAm: new Date(), antwort: antwort.antwort, ...felder(antwort) });
  } catch (error) {
    // Nur was die TSE betrifft, ist ein Ausfall; ein Fehler der Datenbank bleibt einer
    if (!(error instanceof TseError)) throw error;
    return schreibeSchritt(actor, { ...gemeinsam, gelungen: false, beendetAm: new Date(), fehler: fehlertext(error) });
  }
}

/** Beginnt den Vorgang bei der TSE; ist er schon begonnen, passiert nichts */
export async function signiereStart(u: Signaturumgebung): Promise<SchrittRow> {
  const da = await gelungenerSchritt(u.vorgang.id, "start");
  if (da) return da;
  const tse = verbindungZu(u.tse);
  return rufe(
    u,
    "start",
    (v, signal) => tse.starte(v, signal),
    ({ transaktion, zeit }) => ({ transaktion, zeit }),
  );
}

/** Beendet den Vorgang mit seinem Datensatz. Scheitert schon der Beginn, ist das der Ausfall, und ein Ende gibt es nicht */
export async function signiereEnde(u: Signaturumgebung, vorgangsdaten: string): Promise<SchrittRow> {
  const da = await gelungenerSchritt(u.vorgang.id, "ende");
  if (da) return da;
  const start = await signiereStart(u);
  if (!start.gelungen) return start;
  const tse = verbindungZu(u.tse);
  return rufe<TseEnde>(
    u,
    "ende",
    (v, signal) => tse.beende(v, { transaktion: start.transaktion!, zeit: start.zeit! }, vorgangsdaten, signal),
    ({ transaktion, zeit, startzeit, zaehler, signatur, vorgangsdaten: daten }) => ({ transaktion, zeit, startzeit, zaehler, signatur, vorgangsdaten: daten }),
  );
}

/** Angaben für QR-Code und Prüfung aus einem gelungenen Ende */
export const signaturVon = (kasse: string, tse: Pick<TseRow, "algorithmus" | "zeitformat" | "schluessel">, s: SchrittRow): TseSignatur => ({
  kasse,
  vorgangsdaten: s.vorgangsdaten!,
  transaktion: s.transaktion!,
  zaehler: s.zaehler!,
  start: s.startzeit!.toISOString(),
  ende: s.zeit!.toISOString(),
  algorithmus: tse.algorithmus!,
  zeitformat: tse.zeitformat!,
  signatur: s.signatur!,
  schluessel: tse.schluessel!,
});

/** Rechnet die Signatur nach. Ein Hinweis für den Inhaber, kein Ausfall: Die Kasse hat signiert bekommen, was sie geschickt hat */
export const pruefeSchritt = (kasse: KasseRow, tse: TseRow, schritt: SchrittRow): Pruefergebnis =>
  pruefeSignatur(signaturVon(kasse.seriennummer, tse, schritt));
