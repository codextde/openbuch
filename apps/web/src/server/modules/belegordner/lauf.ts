import { createHash } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { belegordner, belegordnerDateien } from "../../db/openbuch/belegordner.ts";
import { reportInternalError, userMessage } from "../../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { DocumentError, uploadDocument } from "../belege/index.ts";
import { OrdnerError, type OrdnerDatei, type Quelle } from "./quelle.ts";
import { type Belegordner, faelligeOrdner, ordnerLaden, quelleVon } from "./verwaltung.ts";

/*
 * Holt neue Dateien aus einem Belegordner: Beleg anlegen, Ergebnis festhalten, Datei in den Unterordner verschieben, in dieser
 * Reihenfolge. Bricht es dazwischen ab, erkennt der nächste Lauf den Beleg am SHA-256 und legt keinen zweiten an.
 */

export const ORDNER_ACTOR = "system:belegordner";
/** Je Lauf höchstens so viele Dateien; der nächste macht weiter */
const JE_LAUF = 50;
/** Abstand der Läufe in Minuten */
const TAKT = { ordner: 2, webdav: 15 } as const;

type Datei = typeof belegordnerDateien.$inferSelect;
type Ergebnis = Pick<Datei, "ergebnis" | "grund" | "documentId"> & { sha256: string | null };
export interface OrdnerLauf {
  neu: number;
  doppelt: number;
  abgelehnt: number;
  /** Gerade erst angekommen; sie kommen mit dem nächsten Lauf */
  warten: number;
}

async function bekannt(ordnerId: string, { name, kennzeichen }: OrdnerDatei): Promise<Datei | undefined> {
  const d = belegordnerDateien;
  const [zeile] = await db
    .select()
    .from(d)
    .where(and(eq(d.ordnerId, ordnerId), eq(d.name, name), eq(d.kennzeichen, kennzeichen)));
  return zeile;
}

const abgelehnt = (grund: string, sha256: string | null = null): Ergebnis => ({ ergebnis: "abgelehnt", grund, sha256, documentId: null });

async function uebernehmen(ordner: Belegordner, quelle: Quelle, { name, groesse }: OrdnerDatei): Promise<Ergebnis> {
  if (groesse > MAX_DOCUMENT_SIZE) return abgelehnt("Die Datei ist größer als 20 MB.");
  const bytes = await quelle.lesen(name);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  try {
    const beleg = await uploadDocument(
      ORDNER_ACTOR,
      { bytes, filename: name },
      { note: `Aus dem Belegordner „${ordner.name}“`, background: (arbeit) => void arbeit.catch((e: unknown) => console.error("KI-Auslesung", e)) },
    );
    return beleg.duplicate
      ? { ergebnis: "doppelt", grund: "Diese Datei ist schon als Beleg da.", sha256, documentId: beleg.id }
      : { ergebnis: "uebernommen", grund: "", sha256, documentId: beleg.id };
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    return abgelehnt(error.message, sha256);
  }
}

async function datei(ordner: Belegordner, quelle: Quelle, d: OrdnerDatei, lauf: OrdnerLauf): Promise<void> {
  const frueher = await bekannt(ordner.id, d);
  // Abgelehnt und unverändert: Sie bleibt liegen, bis jemand sie ersetzt oder wegräumt
  if (frueher?.ergebnis === "abgelehnt") return;
  if (!frueher) {
    const ergebnis = await uebernehmen(ordner, quelle, d);
    await withActor(ORDNER_ACTOR, (tx) =>
      tx
        .insert(belegordnerDateien)
        .values({ ordnerId: ordner.id, name: d.name, kennzeichen: d.kennzeichen, ...ergebnis })
        .onConflictDoNothing(),
    );
    lauf[ergebnis.ergebnis === "uebernommen" ? "neu" : ergebnis.ergebnis]++;
    if (ergebnis.ergebnis === "abgelehnt") return;
  }
  await quelle.ablegen(d.name);
}

/** Ein Fehler an einer Datei hält die übrigen nicht auf; der erste steht danach am Ordner */
async function durchgehen(ordner: Belegordner): Promise<{ lauf: OrdnerLauf; fehler: string }> {
  const lauf: OrdnerLauf = { neu: 0, doppelt: 0, abgelehnt: 0, warten: 0 };
  const fehler: string[] = [];
  const quelle = quelleVon(ordner);
  const dateien = await quelle.liste();
  const bereit = dateien.filter((d) => !d.frisch);
  lauf.warten = dateien.length - bereit.length;
  // let: zählt nur, was dieser Lauf wirklich anfasst; liegen gebliebene halten neue nicht auf
  let angefasst = 0;
  for (const d of bereit) {
    if (angefasst >= JE_LAUF) break;
    if ((await bekannt(ordner.id, d))?.ergebnis === "abgelehnt") continue;
    angefasst++;
    try {
      await datei(ordner, quelle, d, lauf);
    } catch (error) {
      const grund = userMessage(error) ?? reportInternalError("Belegordner", error);
      fehler.push(`${d.name}: ${grund}`);
    }
  }
  const mehr = fehler.length > 1 ? ` (und ${fehler.length - 1} weitere)` : "";
  return { lauf, fehler: fehler.length > 0 ? `${fehler[0]}${mehr}` : "" };
}

async function belegen(id: string): Promise<boolean> {
  const frei = or(isNull(belegordner.laeuftSeit), lt(belegordner.laeuftSeit, sql`now() - interval '1 hour'`));
  const zeilen = await withActor(ORDNER_ACTOR, (tx) =>
    tx
      .update(belegordner)
      .set({ laeuftSeit: sql`now()` })
      .where(and(eq(belegordner.id, id), frei))
      .returning({ id: belegordner.id }),
  );
  return zeilen.length > 0;
}

async function einLauf(id: string): Promise<{ lauf: OrdnerLauf | null; fehler: string }> {
  const ergebnis = await (async () => {
    try {
      return await durchgehen(await ordnerLaden(id));
    } catch (error) {
      return { lauf: null, fehler: userMessage(error) ?? reportInternalError("Belegordner", error) };
    }
  })();
  const werte = { letzterLauf: sql`now()`, letzterFehler: ergebnis.fehler.slice(0, 500), laeuftSeit: null };
  await withActor(ORDNER_ACTOR, (tx) => tx.update(belegordner).set(werte).where(eq(belegordner.id, id)));
  return ergebnis;
}

/** „Jetzt nachsehen“ */
export async function ordnerAbrufen(id: string): Promise<OrdnerLauf> {
  await ordnerLaden(id);
  if (!(await belegen(id))) throw new OrdnerError("OpenBuch sieht gerade schon in diesem Ordner nach.");
  const { lauf, fehler } = await einLauf(id);
  if (fehler) throw new OrdnerError(fehler);
  return lauf!;
}

export async function runDueBelegordner(): Promise<{ neu: number; fehler: string[] }> {
  const fehler: string[] = [];
  // let: Belege aus allen Ordnern
  let neu = 0;
  for (const { id, name } of await faelligeOrdner(TAKT)) {
    if (!(await belegen(id))) continue;
    const ergebnis = await einLauf(id);
    neu += ergebnis.lauf?.neu ?? 0;
    if (ergebnis.fehler) fehler.push(`Belegordner ${name}: ${ergebnis.fehler}`);
  }
  return { neu, fehler };
}
