import { networkErrorText } from "@haben/core";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { ausgehend } from "../../../ausgehend.ts";
import { db } from "../../../db/index.ts";
import { datevAnfragen, type DatevUmgebung } from "../../../db/openbuch/datev-verbindung.ts";

/*
 * Jede Anfrage an DATEV geht durch `sende` und steht danach im technischen Protokoll, wie DATEV es von jedem Programm verlangt:
 * Zeit, Methode, volle Adresse, Kopf, Status und die Kennungen der Antwort. Clientschlüssel und Tokens stehen nie darin.
 */

const AUFBEWAHREN = sql`now() - interval '30 days'`;
const HOECHSTENS_BYTES = 16 * 1024 * 1024;
const VERMERK_ZEICHEN = 20_000;
const ANTWORT_KOPF = ["content-type", "location", "retry-after", "total-items", "x-global-transaction-id", "v-cap-request-id"];

export interface Antwort {
  status: number;
  kopf: Headers;
  text: string;
}

/** DATEV hat nicht oder nicht vollständig geantwortet; ob die Anfrage ankam, ist offen */
export class KeineAntwort extends Error {}

/** Was von der Antwort ins Protokoll kommt: nichts (Tokens), nur Fehler (Angaben zum Mandanten) oder alles (Stand eines Auftrags) */
export type Vermerk = "nie" | "fehler" | "immer";

async function lies(response: Response): Promise<string> {
  const teile: Uint8Array[] = [];
  // let: gelesene Bytes, damit eine Antwort ohne Ende den Speicher nicht füllt
  let bytes = 0;
  for await (const teil of response.body ?? []) {
    bytes += teil.byteLength;
    if (bytes > HOECHSTENS_BYTES) throw new Error("Antwort zu groß");
    teile.push(teil);
  }
  return Buffer.concat(teile).toString("utf8");
}

const ohneGeheimnis = (headers: RequestInit["headers"]) => Object.fromEntries([...new Headers(headers)].filter(([name]) => name !== "authorization"));

export async function sende(umgebung: DatevUmgebung, url: string, init: RequestInit, vermerk: Vermerk, fristMs = 30_000): Promise<Antwort> {
  const beginn = performance.now();
  const halteFest = (werte: Pick<typeof datevAnfragen.$inferInsert, "status" | "antwortKopf" | "antwort">) =>
    db.insert(datevAnfragen).values({
      ...{ umgebung, methode: init.method ?? "GET", adresse: url, kopf: ohneGeheimnis(init.headers) },
      dauerMs: Math.round(performance.now() - beginn),
      ...werte,
    });
  // Eigene Verbindung: Bricht eine wiederverwendete ab, sendet Bun die Anfrage von selbst noch einmal
  const antwort = await ausgehend(url, { ...init, keepalive: false, signal: AbortSignal.timeout(fristMs) })
    .then(async (response): Promise<Antwort> => ({ status: response.status, kopf: response.headers, text: await lies(response) }))
    .catch(async (error: unknown) => {
      await halteFest({ status: null, antwort: `Keine Antwort: ${networkErrorText(error)}` });
      throw new KeineAntwort(networkErrorText(error), { cause: error });
    });
  const merken = vermerk === "immer" || (vermerk === "fehler" && antwort.status >= 400);
  await halteFest({
    status: antwort.status,
    antwortKopf: Object.fromEntries(ANTWORT_KOPF.flatMap((name) => (antwort.kopf.has(name) ? [[name, antwort.kopf.get(name)!]] : []))),
    antwort: merken ? antwort.text.slice(0, VERMERK_ZEICHEN) : "",
  });
  return antwort;
}

/** Für die Anmeldung (anbieter-anmeldung.ts): derselbe Weg hinaus, ohne ein Wort der Antwort im Protokoll */
export const sendeStill =
  (umgebung: DatevUmgebung): typeof ausgehend =>
  async (url, init = {}) => {
    const { status, kopf, text } = await sende(umgebung, String(url), init, "nie");
    return new Response(text || null, { status, headers: { "content-type": kopf.get("content-type") ?? "application/json" } });
  };

export const altesProtokollLoeschen = () => db.delete(datevAnfragen).where(lt(datevAnfragen.am, AUFBEWAHREN));

/** Zum Weitergeben an den Support: eine Anfrage je Zeile als JSON, die jüngste zuerst */
export async function protokollDatei(umgebung: DatevUmgebung): Promise<string> {
  const a = datevAnfragen;
  const zeilen = await db
    .select()
    .from(a)
    .where(and(eq(a.umgebung, umgebung), gte(a.am, AUFBEWAHREN)))
    .orderBy(desc(a.am))
    .limit(20_000);
  return zeilen.map(({ id: _, ...zeile }) => `${JSON.stringify(zeile)}\n`).join("");
}
