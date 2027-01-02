import { TSE_VORGANGSART, type TseSignatur } from "@haben/core";
import { eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { ladenkasseAusfaelle, ladenkasseAusfallEnden, ladenkasseTseSchritte } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { LadenkasseError } from "../fehler.ts";
import { pruefeSignatur } from "../signatur/pruefen.ts";
import { mitGrenze } from "../tse/grenze.ts";
import { fremdesEnde, type TseEnde, TseError, type TseStart, type TseVorgang } from "../tse/schnittstelle.ts";
import { laufendeUhr, type TseRow, verbindungZu } from "../tse/verbinden.ts";
import { type KasseRow, offenerAusfall, type SchrittRow, type VorgangRow } from "./lesen.ts";

/*
 * Aufrufe der TSE mit Zeitgrenze und Protokoll. Jeder Verkauf fragt die TSE selbst, auch wenn sie eben noch ausgefallen
 * war. Ein Ausfall entsteht nur hier, aus einem gescheiterten Aufruf, und endet mit dem nächsten gelungenen (AEAO zu
 * § 146a, Nr. 1.14); von Hand lässt er sich weder beginnen noch beenden. Lehnt die TSE nur unsere Anfrage ab, etwa wegen
 * einer falschen PIN, ist sie nicht ausgefallen: Dann geht an dieser Kasse nichts, bis der Zugang stimmt. Auch wer eine
 * begonnene Transaktion bei der TSE abbricht, macht aus ihr keinen Ausfall: Derselbe Verkauf bekommt eine neue.
 */

/** Länger wartet kein Kunde; danach geht der Verkauf mit dem Hinweis auf den Ausfall weiter */
const GRENZE = 5_000;
/** Für jeden weiteren Versuch zu derselben Transaktion. Der erste hat immer die volle Zeit, sonst bliebe eine langsame TSE „ausgefallen“ */
const GRENZE_NOCH_EINMAL = 2_000;

export interface Signaturumgebung {
  actor: string;
  kasse: KasseRow;
  tse: TseRow;
  vorgang: VorgangRow;
  /** Uhr der Kasse */
  jetzt: Date;
}

/** Hält den Ausfall fest: Der erste gescheiterte Aufruf beginnt ihn, der nächste gelungene beendet ihn */
async function merkeAusfall(tx: Tx, schritt: SchrittRow): Promise<void> {
  const offen = await offenerAusfall(schritt.tseId, tx);
  if (schritt.gelungen && offen) await tx.insert(ladenkasseAusfallEnden).values({ ausfallId: offen.id, schrittId: schritt.id, ende: schritt.beendetAm });
  if (!schritt.gelungen && !schritt.abgelehnt && !offen) await beginneAusfall(tx, schritt);
}

const beginneAusfall = (tx: Tx, schritt: SchrittRow) =>
  tx.insert(ladenkasseAusfaelle).values({ tseId: schritt.tseId, schrittId: schritt.id, beginn: schritt.begonnenAm, grund: schritt.fehler });

/**
 * Die Kasse hängt inzwischen an einer anderen TSE, und die alte nimmt den letzten offenen Vorgang nicht mehr an: Für ihn gilt
 * sie als ausgefallen, mit dem Grund, den sie genannt hat. Anders kommt eine Ablehnung nie in die Liste der Ausfälle
 */
export async function gibAuf(tx: Tx, schritt: SchrittRow): Promise<void> {
  if (!(await offenerAusfall(schritt.tseId, tx))) await beginneAusfall(tx, schritt);
}

async function schreibeSchritt(actor: string, werte: typeof ladenkasseTseSchritte.$inferInsert): Promise<SchrittRow> {
  return withActor(actor, async (tx) => {
    const [row] = await tx.insert(ladenkasseTseSchritte).values(werte).returning();
    await merkeAusfall(tx, row!);
    return row!;
  });
}

const schritteZu = (vorgangId: string): Promise<SchrittRow[]> => db.select().from(ladenkasseTseSchritte).where(eq(ladenkasseTseSchritte.vorgangId, vorgangId));

const gelungen = (schritte: readonly SchrittRow[], schritt: SchrittRow["schritt"], kennung?: string) =>
  schritte.find((s) => s.gelungen && s.schritt === schritt && (kennung === undefined || s.kennung === kennung));

/** Die Kennung, unter der der Vorgang bei der TSE läuft. Ist sie dort verbraucht, vergibt der Server eine neue */
function kennungVon(vorgang: VorgangRow, schritte: readonly SchrittRow[]): string {
  if (schritte.length === 0) return vorgang.tseKennung;
  const verbraucht = new Set(schritte.filter((s) => s.verbraucht).map((s) => s.kennung));
  return schritte.find((s) => !verbraucht.has(s.kennung))?.kennung ?? crypto.randomUUID();
}

async function rufe<T extends TseStart>(
  { actor, kasse, tse, vorgang, jetzt }: Signaturumgebung,
  schritt: SchrittRow["schritt"],
  kennung: string,
  aufruf: (v: TseVorgang, signal: AbortSignal) => Promise<T>,
  felder: (antwort: T) => Partial<typeof ladenkasseTseSchritte.$inferInsert>,
): Promise<SchrittRow> {
  const schonGescheitert = (await schritteZu(vorgang.id)).some((s) => s.kennung === kennung && !s.gelungen);
  const uhr = laufendeUhr(jetzt);
  const gemeinsam = { vorgangId: vorgang.id, tseId: tse.id, kennung, schritt, begonnenAm: uhr() };
  const v = { id: kennung, kasseId: kasse.tseKennung, seriennummer: kasse.seriennummer };
  // let: Die Antwort gehört auch dann ins Protokoll, wenn ihre Signatur nicht stimmt
  let antwort: T | undefined;
  try {
    antwort = await mitGrenze(schonGescheitert ? GRENZE_NOCH_EINMAL : GRENZE, (signal) => aufruf(v, signal));
    const werte = felder(antwort);
    return await schreibeSchritt(actor, { ...gemeinsam, gelungen: true, beendetAm: uhr(), antwort: antwort.antwort, ...werte });
  } catch (error) {
    // Nur was die TSE betrifft, steht im Protokoll; ein Fehler der Datenbank bleibt einer
    if (!(error instanceof TseError)) throw error;
    return schreibeSchritt(actor, {
      ...gemeinsam,
      gelungen: false,
      abgelehnt: error.abgelehnt,
      verbraucht: error.verbraucht,
      beendetAm: uhr(),
      fehler: fehlertext(error),
      antwort: antwort?.antwort ?? null,
    });
  }
}

async function beginne(u: Signaturumgebung): Promise<SchrittRow> {
  const schritte = await schritteZu(u.vorgang.id);
  const kennung = kennungVon(u.vorgang, schritte);
  const da = gelungen(schritte, "start", kennung);
  if (da) return da;
  const tse = verbindungZu(u.tse, { uhr: laufendeUhr(u.jetzt) });
  return rufe(
    u,
    "start",
    kennung,
    (v, signal) => tse.starte(v, signal),
    ({ transaktion, zeit }) => ({ transaktion, zeit }),
  );
}

/** Beginnt den Vorgang bei der TSE; ist er schon begonnen, passiert nichts */
export async function signiereStart(u: Signaturumgebung): Promise<SchrittRow> {
  const start = await beginne(u);
  return start.verbraucht ? beginne(u) : start;
}

/** Eine Signatur, die nicht zum Schlüssel der TSE passt, ist keine: Der Beleg sagt dann, dass die TSE ausgefallen ist */
function geprueft({ kasse, tse }: Signaturumgebung, { transaktion, zeit, startzeit, zaehler, signatur, vorgangsdaten, nachgeholt }: TseEnde) {
  const werte = { transaktion, zeit, startzeit, zaehler, signatur, vorgangsdaten };
  if (pruefeSignatur(signaturVon(kasse.seriennummer, tse, werte)) !== "gueltig")
    throw nachgeholt ? fremdesEnde() : new TseError("Die Signatur der TSE passt nicht zu ihrem Zertifikat.");
  return werte;
}

async function beende(u: Signaturumgebung, vorgangsdaten: string, start: SchrittRow): Promise<SchrittRow> {
  if (!start.gelungen) return start;
  const tse = verbindungZu(u.tse, { uhr: laufendeUhr(u.jetzt) });
  return rufe<TseEnde>(
    u,
    "ende",
    start.kennung,
    (v, signal) => tse.beende(v, { transaktion: start.transaktion!, zeit: start.zeit! }, { art: TSE_VORGANGSART, daten: vorgangsdaten }, signal),
    (antwort) => geprueft(u, antwort),
  );
}

/**
 * Beendet den Vorgang mit seinem Datensatz. Scheitert schon der Beginn, gibt es kein Ende, und der gescheiterte Beginn kommt
 * zurück. Ist die Transaktion bei der TSE verbraucht, signiert gleich danach eine neue denselben Verkauf
 */
export async function signiereEnde(u: Signaturumgebung, vorgangsdaten: string, begonnen?: SchrittRow): Promise<SchrittRow> {
  const da = gelungen(await schritteZu(u.vorgang.id), "ende");
  if (da) return da;
  const ende = await beende(u, vorgangsdaten, begonnen ?? (await signiereStart(u)));
  return ende.verbraucht ? beende(u, vorgangsdaten, await signiereStart(u)) : ende;
}

/** Lehnt die TSE ab, was die Kasse schickt, geht hier nichts weiter, auch nicht ohne Signatur. `folge` sagt, was das für das Geld heißt */
export function verlangeAnnahme(schritt: SchrittRow, folge: string): void {
  if (schritt.abgelehnt)
    throw new LadenkasseError(`Die TSE nimmt den Vorgang nicht an: ${schritt.fehler} ${folge} Der Inhaber prüft die TSE unter „Einrichten“.`);
}

type Endangaben = { [K in "transaktion" | "zaehler" | "startzeit" | "zeit" | "signatur" | "vorgangsdaten"]: SchrittRow[K] };

/** Angaben für QR-Code und Prüfung aus einem gelungenen Ende */
export const signaturVon = (kasse: string, tse: Pick<TseRow, "algorithmus" | "zeitformat" | "schluessel">, s: Endangaben): TseSignatur => ({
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
