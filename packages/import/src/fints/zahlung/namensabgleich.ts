import { XMLParser } from "fast-xml-parser";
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
  /** Was die Bank genannt hat, nach EndToEndId; eine Überweisung, die in einem Sammler fehlt, passt. Eine einzelne steht unter „“ */
  zeilen: Record<string, AbgleichZeile>;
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

const ohneHtml = (text: string) =>
  text
    .replace(/<br\s*\/?>|<p>|<\/p>|<\/li>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

const LISTEN = new Set(["TxInfAndSts", "StsRsnInf", "AddtlInf"]);
const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, isArray: (name) => LISTEN.has(name) });

interface Transaktion {
  OrgnlEndToEndId?: string;
  TxSts?: string;
  StsRsnInf?: { AddtlInf?: string[] }[];
}

/**
 * Ergebnisse aus der pain.002; sie nennt nur, was nicht „gleich“ ist (Data Dictionary, Art der Lieferung). Den Namen, den die
 * Bank des Empfängers kennt, und den Grund nennt sie als Zusatzangabe zum Status (AddtlInf); so liest ihn auch hbci4java.
 */
function ausPain002(xml: string): Record<string, AbgleichZeile> {
  const dokument = parser.parse(xml) as { Document?: { CstmrPmtStsRpt?: { OrgnlPmtInfAndSts?: { TxInfAndSts?: Transaktion[] } } } };
  const transaktionen = dokument.Document?.CstmrPmtStsRpt?.OrgnlPmtInfAndSts?.TxInfAndSts ?? [];
  return Object.fromEntries(
    transaktionen.flatMap((t) => {
      const ergebnis = ERGEBNIS[t.TxSts ?? ""];
      if (!ergebnis || !t.OrgnlEndToEndId) return [];
      const text =
        (t.StsRsnInf ?? [])
          .flatMap((s) => s.AddtlInf ?? [])
          .join("")
          .trim() || null;
      return [
        [t.OrgnlEndToEndId, { ergebnis, nameLautBank: ergebnis === "aehnlich" ? text : null, grund: ergebnis === "nicht_moeglich" ? text : null }] as const,
      ];
    }),
  );
}

/** Liest HIVPP (Prüfergebnis) oder HIVOO (Verzicht); null, wenn die Antwort keines enthält */
export function abgleichLesen(antwort: Message): Abgleichsantwort | null {
  const verzicht = antwort.findAllUnknownSegments("HIVOO")[0]?.rawData;
  if (verzicht !== undefined) {
    const [vopId, hinweis] = zerlegen(verzicht, "+").map(feldwert);
    return { vopId: vopId ?? null, pollingId: null, warten: 0, geprueft: false, zeilen: {}, hinweis: hinweis ? ohneHtml(hinweis) : null };
  }
  const roh = antwort.findAllUnknownSegments("HIVPP")[0]?.rawData;
  if (roh === undefined) return null;
  const felder = zerlegen(roh, "+");
  const [vopId, , pollingId, , bericht, einzeln, hinweis, warten] = felder;
  const [, , name, , code, grund] = zerlegen(einzeln ?? "", ":").map(feldwert);
  const ergebnis = ERGEBNIS[code ?? ""];
  const xml = feldwert(bericht);
  return {
    vopId: feldwert(vopId) ?? null,
    pollingId: feldwert(pollingId) ?? null,
    warten: Number(feldwert(warten) ?? 0),
    geprueft: ergebnis !== undefined || xml !== undefined,
    zeilen: ergebnis
      ? { "": { ergebnis, nameLautBank: ergebnis === "aehnlich" ? (name ?? null) : null, grund: ergebnis === "nicht_moeglich" ? (grund ?? null) : null } }
      : xml
        ? ausPain002(alsUtf8(xml))
        : {},
    hinweis: feldwert(hinweis) ? ohneHtml(feldwert(hinweis)!) : null,
  };
}
