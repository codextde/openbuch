import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { Message } from "lib-fints";
import { alsUtf8, feldwert, zerlegen } from "./rohsegment.ts";

/*
 * Namensabgleich vor jeder Überweisung (Art. 5c VO (EU) 260/2012): Die Bank des Empfängers vergleicht Name und IBAN. FinTS,
 * Verification of Payee V1.02, C.10.7: Antwort HIVPP mit Einzelergebnis oder als pain.002, bei großen Sammlern in Teilen.
 */

/** gleich, aehnlich (mit dem Namen, den die Bank kennt), anders, nicht_moeglich */
export type AbgleichErgebnis = "gleich" | "aehnlich" | "anders" | "nicht_moeglich";

export interface AbgleichZeile {
  ergebnis: AbgleichErgebnis;
  /** Name laut Bank des Empfängers, nur bei „aehnlich“ */
  nameLautBank: string | null;
  /** Begründung der Bank, wenn sie nicht vergleichen konnte */
  grund: string | null;
}

export interface Abgleich {
  /** false: Es gab keinen Abgleich, etwa nach einem Verzicht */
  geprueft: boolean;
  /** Was die Bank genannt hat, nach EndToEndId; eine Überweisung ohne eigene Kennung steht unter „“ */
  zeilen: Record<string, AbgleichZeile>;
  /**
   * Was für eine Überweisung gilt, die in `zeilen` fehlt: „gleich“ nur, wenn die Bank ausdrücklich sagt, dass alle übrigen
   * passen (Code 0025, RCVC zum ganzen Auftrag oder die Anzahl je Status), sonst „nicht_moeglich“
   */
  rest: "gleich" | "nicht_moeglich";
  /** Hinweis der Bank zur Haftung; sie verlangt, dass man ihn zeigt */
  hinweis: string | null;
}

/** Eine Antwort der Bank zum Abgleich; ohne `vopId` ist er noch nicht fertig */
export interface Abgleichsantwort extends Abgleich {
  vopId: string | null;
  pollingId: string | null;
  /** Sekunden bis zur nächsten Frage, solange der Abgleich läuft */
  warten: number;
}

const ERGEBNIS: Record<string, AbgleichErgebnis> = { RCVC: "gleich", RVMC: "aehnlich", RVNM: "anders", RVNA: "nicht_moeglich" };

/** Längster Hinweis, den OpenBuch zeigt; davor gekürzt, weil die Ausdrücke unten bei sehr langem Text langsam werden */
const HINWEIS_ZEICHEN = 4000;

const ohneHtml = (text: string) =>
  text
    .slice(0, HINWEIS_ZEICHEN)
    .replace(/<br\s*\/?>|<p>|<\/p>|<\/li>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

const LISTEN = new Set(["TxInfAndSts", "StsRsnInf", "AddtlInf", "OrgnlPmtInfAndSts", "NbOfTxsPerSts"]);
const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, isArray: (name) => LISTEN.has(name) });

interface Transaktion {
  OrgnlEndToEndId?: string;
  TxSts?: string;
  StsRsnInf?: { AddtlInf?: string[] }[];
}

interface JeStatus {
  DtldNbOfTxs?: string;
  DtldSts?: string;
}

interface Pain002 {
  Document?: {
    CstmrPmtStsRpt?: {
      OrgnlGrpInfAndSts?: { GrpSts?: string; NbOfTxsPerSts?: JeStatus[] };
      OrgnlPmtInfAndSts?: { PmtInfSts?: string; NbOfTxsPerSts?: JeStatus[]; TxInfAndSts?: Transaktion[] }[];
    };
  };
}

type Ergebnisse = Pick<Abgleich, "zeilen" | "rest">;

const UNKLAR: AbgleichZeile = { ergebnis: "nicht_moeglich", nameLautBank: null, grund: "Die Bank nennt dazu kein eindeutiges Ergebnis." };

const zeile = (status: string | undefined, text: string | null): AbgleichZeile => {
  const ergebnis = ERGEBNIS[status ?? ""];
  if (!ergebnis) return UNKLAR;
  return { ergebnis, nameLautBank: ergebnis === "aehnlich" ? text : null, grund: ergebnis === "nicht_moeglich" ? text : null };
};

/**
 * Ergebnisse aus der pain.002 zu `anzahl` Überweisungen; null, wenn der Bericht abgeschnitten ist. Den Namen, den die Bank des
 * Empfängers kennt, und den Grund nennt sie als Zusatzangabe zum Status (AddtlInf); so liest ihn auch hbci4java. Ein
 * unbekannter Status und eine Überweisung, zu der nichts dasteht, gelten als „nicht möglich“: Dann entscheidet die Person.
 */
function ausPain002(xml: string, anzahl: number): Ergebnisse | null {
  const bericht = XMLValidator.validate(xml) === true ? (parser.parse(xml) as Pain002).Document?.CstmrPmtStsRpt : undefined;
  if (!bericht) return null;
  const { OrgnlGrpInfAndSts: gruppe, OrgnlPmtInfAndSts: sammler = [] } = bericht;
  const einzeln = sammler
    .flatMap((s) => s.TxInfAndSts ?? [])
    .map((t) => {
      const text = (t.StsRsnInf ?? []).flatMap((s) => s.AddtlInf ?? []).join("");
      const kennung = t.OrgnlEndToEndId === undefined || t.OrgnlEndToEndId === "NOTPROVIDED" ? "" : t.OrgnlEndToEndId;
      return { kennung, zeile: zeile(t.TxSts, text.slice(0, HINWEIS_ZEICHEN).trim() || null) };
    });
  // Ein „passt“ ohne Kennung sagt bei mehreren Überweisungen nicht, welche gemeint ist
  const zeilen: Ergebnisse["zeilen"] = Object.fromEntries(
    einzeln.filter((e) => e.kennung !== "" || anzahl === 1 || e.zeile.ergebnis !== "gleich").map((e) => [e.kennung, e.zeile] as const),
  );
  const stati = [gruppe?.GrpSts, ...sammler.map((s) => s.PmtInfSts)].filter((s) => s !== undefined);
  // Meldet die Bank zum ganzen Auftrag etwas anderes als zu jeder Überweisung, ist das Ergebnis nicht eindeutig
  if (stati.some((s) => s !== "RCVC") && einzeln.every((e) => e.zeile.ergebnis === "gleich")) zeilen[""] = UNKLAR;
  // Bei Abweichungen nennen manche Banken nur diese und dazu, wie viele Namen passen
  const jeStatus = gruppe?.NbOfTxsPerSts ?? sammler.flatMap((s) => s.NbOfTxsPerSts ?? []);
  const passend = jeStatus.filter((n) => n.DtldSts === "RCVC").reduce((summe, n) => summe + Number(n.DtldNbOfTxs), 0);
  const ungenanntPassend = passend - einzeln.filter((e) => e.zeile.ergebnis === "gleich").length;
  const passt = (stati.length > 0 && stati.every((s) => s === "RCVC")) || (ungenanntPassend > 0 && ungenanntPassend >= anzahl - einzeln.length);
  return { zeilen, rest: passt ? "gleich" : "nicht_moeglich" };
}

/** Was für eine Überweisung herauskam */
export const abgleichZeile = ({ zeilen, rest }: Ergebnisse, endToEndId: string): AbgleichZeile =>
  zeilen[endToEndId] ?? zeilen[""] ?? (rest === "gleich" ? { ergebnis: "gleich", nameLautBank: null, grund: null } : UNKLAR);

/**
 * Ob die Bank zu jeder Überweisung ausdrücklich „passt“ gesagt hat; nur dann bestätigt OpenBuch das Ergebnis ohne Rückfrage.
 * Ohne `kennungen` (Dauerauftrag, einzelne Überweisung) zählt das Ergebnis unter „“.
 */
export const allesPasst = (abgleich: Abgleich, kennungen: readonly string[]): boolean =>
  abgleich.geprueft &&
  Object.values(abgleich.zeilen).every((z) => z.ergebnis === "gleich") &&
  (kennungen.length > 0 ? kennungen : [""]).every((k) => abgleichZeile(abgleich, k).ergebnis === "gleich");

/** 0025 „Keine Namensabweichung“ */
const KEINE_ABWEICHUNG = 25;

function ergebnisse(antwort: Message, bericht: string | undefined, einzeln: string | undefined, anzahl: number): Ergebnisse {
  const [, , name, , code, grund] = zerlegen(einzeln ?? "", ":").map(feldwert);
  if (code) return { zeilen: { "": zeile(code, (code === "RVMC" ? name : grund)?.slice(0, HINWEIS_ZEICHEN) ?? null) }, rest: "nicht_moeglich" };
  const gelesen = bericht ? ausPain002(alsUtf8(bericht), anzahl) : { zeilen: {}, rest: "nicht_moeglich" as const };
  if (!gelesen) return { zeilen: {}, rest: "nicht_moeglich" };
  return antwort.hasReturnCode(KEINE_ABWEICHUNG) ? { ...gelesen, rest: "gleich" } : gelesen;
}

/** Liest HIVPP (Prüfergebnis) oder HIVOO (Verzicht) zu `anzahl` Überweisungen; null, wenn die Antwort keines enthält */
export function abgleichLesen(antwort: Message, anzahl: number): Abgleichsantwort | null {
  const verzicht = antwort.findAllUnknownSegments("HIVOO")[0]?.rawData;
  if (verzicht !== undefined) {
    const [vopId, hinweis] = zerlegen(verzicht, "+").map(feldwert);
    const ohne = { geprueft: false, zeilen: {}, rest: "nicht_moeglich" as const };
    return { vopId: vopId ?? null, pollingId: null, warten: 0, ...ohne, hinweis: hinweis ? ohneHtml(hinweis) : null };
  }
  const roh = antwort.findAllUnknownSegments("HIVPP")[0]?.rawData;
  if (roh === undefined) return null;
  const [vopId, , pollingId, , bericht, einzeln, hinweis, warten] = zerlegen(roh, "+");
  return {
    vopId: feldwert(vopId) ?? null,
    pollingId: feldwert(pollingId) ?? null,
    warten: Number(feldwert(warten) ?? 0),
    geprueft: true,
    ...ergebnisse(antwort, feldwert(bericht), einzeln, anzahl),
    hinweis: feldwert(hinweis) ? ohneHtml(feldwert(hinweis)!) : null,
  };
}
