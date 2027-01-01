import { eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { type FirmenStand, openbuchFirmen } from "../db/openbuch/firmen.ts";
import { gesamteUmgebung } from "../env.ts";
import { zentraleName } from "./ablage.ts";
import { type Firma, fuerJedeFirma, HAUPTFIRMA, inFirma, inZentrale, setzeFirmen, setzeVorgabe, ZENTRALE } from "./kontext.ts";

/*
 * Das Verzeichnis der Firmen im Speicher des Servers. Jede Anfrage und jeder Hintergrundlauf wartet auf `firmenBereit`; ohne
 * zweite Firma kostet das eine Abfrage beim Start.
 */

export interface Eintrag extends Firma {
  stand: FirmenStand;
  fehler: string | null;
}

const LADEN = Symbol.for("openbuch.firmen.laden");
const GELADEN = Symbol.for("openbuch.firmen.geladen");
/** Prozessweit wie der Stand in kontext.ts */
const prozessweit = globalThis as { [LADEN]?: Promise<void>; [GELADEN]?: boolean };

/** Die Zentrale gilt ab dem Umzug der Zugänge (aufteilen.ts); eine erst halb angelegte zählt nicht */
async function eintraegeLesen(): Promise<Eintrag[] | null> {
  const name = zentraleName(gesamteUmgebung().DATABASE_URL);
  if (name === null) return null;
  const da = await inFirma(HAUPTFIRMA, () => db.execute(sql`select 1 from pg_database where datname = ${name}`));
  if (da.length === 0) return null;
  return inFirma(ZENTRALE, async () => {
    const [tabelle] = await db.execute<{ da: boolean }>(sql`select to_regclass('public.openbuch_firmen') is not null as da`);
    if (!tabelle?.da) return null;
    const { nr, kennung, name, farbe, stand, fehler } = openbuchFirmen;
    const zeilen = await db.select({ nr, kennung, name, farbe, stand, fehler }).from(openbuchFirmen).orderBy(nr);
    return zeilen.some((zeile) => zeile.nr === 1) ? zeilen : null;
  });
}

/** Alle Einträge samt bestellter und archivierter, frisch gelesen */
export const alleEintraege = async (): Promise<Eintrag[]> => (await eintraegeLesen()) ?? [];

async function laden(): Promise<void> {
  const eintraege = await eintraegeLesen();
  setzeFirmen(eintraege?.filter((e) => e.stand === "aktiv").map(({ nr, kennung, name, farbe }) => ({ nr, kennung, name, farbe })) ?? null);
  prozessweit[GELADEN] = true;
}

/**
 * Merkt den Lauf für alle, die auf das Verzeichnis warten. Scheitert er, versucht es der nächste Aufruf neu; bis dahin gilt der zuletzt
 * gelesene Stand weiter. Ohne einen gibt es keine Antwort: Sonst gälte still nur die erste Firma.
 */
function merken(lauf: Promise<void>): Promise<void> {
  const gemerkt = lauf.catch((error: unknown) => {
    if (prozessweit[LADEN] === gemerkt) delete prozessweit[LADEN];
    if (!prozessweit[GELADEN]) throw error;
    console.error("Verzeichnis der Firmen", error);
  });
  prozessweit[LADEN] = gemerkt;
  return gemerkt;
}

export const firmenBereit = (): Promise<void> => prozessweit[LADEN] ?? merken(laden());

/** Nach einer Änderung: nach einem laufenden Lesen, sonst überschriebe dessen älterer Stand den neuen. Ein Fehler geht an den Aufrufer */
export async function firmenNeuLaden(): Promise<void> {
  const lauf = (prozessweit[LADEN] ?? Promise.resolve()).catch(() => undefined).then(laden);
  merken(lauf).catch(() => undefined);
  await lauf;
}

const NEUER_VERSUCH = 10_000;

/** Hintergrundläufe: `work` in jeder Firma, sobald das Verzeichnis gelesen ist, und in jeder, die später dazukommt */
export function inJederFirma(work: (firma: Firma) => void): void {
  firmenBereit().then(
    () => fuerJedeFirma(work),
    (error: unknown) => {
      console.error("Verzeichnis der Firmen", error);
      setTimeout(() => inJederFirma(work), NEUER_VERSUCH).unref();
    },
  );
}

/** Name und Farbe im Umschalter folgen den Firmendaten; schreibt nur bei einer Änderung. Misslingt es, zeigt die Seite noch die alten */
export async function eintragAngleichen(firma: Firma, neu: { name: string; farbe: string | null }): Promise<void> {
  if (!neu.name || (firma.name === neu.name && firma.farbe === neu.farbe)) return;
  try {
    await inZentrale(() => db.update(openbuchFirmen).set(neu).where(eq(openbuchFirmen.nr, firma.nr)));
    await firmenNeuLaden();
  } catch (error) {
    console.error("Verzeichnis der Firmen", error);
  }
}

/** Befehle auf der Kommandozeile gelten der Firma aus HABEN_FIRMA, ohne Angabe der einzigen oder `sonst` */
export async function firmaDesBefehls(kennung: string | undefined, sonst?: Firma): Promise<void> {
  await firmenBereit();
  const firmen = (await alleEintraege()).filter(({ stand }) => stand === "aktiv" || stand === "archiviert");
  if (firmen.length === 0) return;
  const firma = firmen.find((f) => f.kennung === kennung) ?? (kennung ? undefined : sonst);
  if (!firma) throw new Error(`Mehrere Firmen: HABEN_FIRMA auf eine von ${firmen.map((f) => f.kennung).join(", ")} setzen.`);
  setzeVorgabe(firma);
}

/**
 * Befehle und Prüfungen beim Start, die jede Firma angehen, auch archivierte und die Zentrale nicht: nacheinander, bis eine mit
 * einem Exit-Code endet. Mit nur einer Firma genau ein Aufruf wie vorher. Beim Start hält eine archivierte, deren Datenbank nicht
 * antwortet, die übrigen nicht auf (`archivierteDuerfenFehlen`).
 */
export async function jedeFirmaDesBefehls(work: () => Promise<number>, { archivierteDuerfenFehlen = false } = {}): Promise<number> {
  await firmenBereit();
  const firmen = (await alleEintraege()).filter(({ stand }) => stand !== "bestellt");
  if (firmen.length === 0) return work();
  for (const firma of firmen) {
    // Beim Start steht die Zeile im Log des Containers, dort wie bei den Hintergrundjobs ohne Namen
    console.log(archivierteDuerfenFehlen ? `Firma ${firma.nr}` : `Firma „${firma.name}“ (${firma.kennung})`);
    const code = await inFirma(firma, work).catch((error: unknown) => {
      if (!archivierteDuerfenFehlen || firma.stand !== "archiviert") throw error;
      console.error(`Archivierte Firma „${firma.name}“ übersprungen:`, error);
      return 0;
    });
    if (code !== 0) return code;
  }
  return 0;
}
