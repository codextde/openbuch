import { XMLParser } from "fast-xml-parser";
import type { Message } from "lib-fints";
import type { FintsAntwort } from "../sitzung.ts";
import type { Dauerauftragsplan } from "./auftrag.ts";
import { hktan, senden } from "./dialog.ts";
import { alsUtf8, feldwert, maskieren, type Rohsegment, zerlegen } from "./rohsegment.ts";
import { ablehnung, type FintsZahlungssitzung, freigabeSenden, tanAnfrage, zahlungsparameter } from "./sitzung.ts";

/* Daueraufträge, die bei der Bank liegen (HKCDB, HICDB; FinTS 3.0 Messages, C.10.2.3.4) */

export interface FintsDauerauftrag {
  empfaenger: string;
  iban: string;
  /** Cent */
  betrag: number;
  zweck: string;
  plan: Dauerauftragsplan;
  /** Ohne Nummer der Bank lässt er sich über FinTS nicht löschen */
  auftragsnummer: string | null;
  loeschbar: boolean;
  /** Wie die Bank ihn liefert; beim Löschen verlangt sie ihn genau so zurück */
  pain: string;
  descriptor: string;
}

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false });

interface Pain {
  Document?: {
    CstmrCdtTrfInitn?: {
      PmtInf?: {
        CdtTrfTxInf?: {
          Amt?: { InstdAmt?: string };
          Cdtr?: { Nm?: string };
          CdtrAcct?: { Id?: { IBAN?: string } };
          RmtInf?: { Ustrd?: string };
        };
      };
    };
  };
}

const datum = (tag: string) => tag.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");

function plan(roh: string | undefined): Dauerauftragsplan | null {
  const [ab, einheit, turnus, tag, bis] = zerlegen(roh ?? "", ":").map(feldwert);
  if (!ab || (einheit !== "M" && einheit !== "W")) return null;
  return { ab: datum(ab), einheit, turnus: Number(turnus), tag: Number(tag), bis: bis ? datum(bis) : null };
}

function lesen(roh: string): FintsDauerauftrag[] {
  const [, descriptor, nachricht, nummer, details, , , , loeschbar] = zerlegen(roh, "+");
  const pain = alsUtf8(feldwert(nachricht) ?? "");
  const tx = (parser.parse(pain) as Pain).Document?.CstmrCdtTrfInitn?.PmtInf?.CdtTrfTxInf;
  const p = plan(details);
  const betrag = Math.round(Number(tx?.Amt?.InstdAmt) * 100);
  if (!tx || !p || !Number.isSafeInteger(betrag)) return [];
  return [
    {
      empfaenger: tx.Cdtr?.Nm ?? "",
      iban: tx.CdtrAcct?.Id?.IBAN ?? "",
      betrag,
      zweck: tx.RmtInf?.Ustrd ?? "",
      plan: p,
      auftragsnummer: feldwert(nummer) ?? null,
      loeschbar: feldwert(loeschbar) !== "N",
      pain,
      descriptor: feldwert(descriptor) ?? "",
    },
  ];
}

/** Höchstens so viele Folgeseiten, falls eine Bank nie aufhört */
const SEITEN = 20;

/** Die Daueraufträge eines Kontos; `tan`: Antwort auf die Anfrage davor, leer bei Freigabe in der App */
export async function fintsDauerauftraege(
  s: FintsZahlungssitzung,
  konto: { iban: string; bic: string | null },
  weiter?: { tan?: string },
): Promise<FintsAntwort<FintsDauerauftrag[]>> {
  const p = zahlungsparameter(s, "dauerauftraege");
  if (!p) return { art: "abgelehnt", meldung: "Diese Bank gibt Daueraufträge nicht über FinTS heraus.", codes: [] };
  const mitTan = s.dialog.client.config.bankingInformation.bpd?.allowedTransactions.find((t) => t.transId === p.segment)?.tanRequired ?? false;
  const anfordern = (aufsetzpunkt?: string): Promise<Message> => {
    const felder = [[konto.iban, ...(konto.bic ? [konto.bic] : [])].map(maskieren).join(":"), maskieren(p.descriptor)];
    const segment: Rohsegment = { id: p.segment, version: p.version, text: [...felder, ...(aufsetzpunkt ? ["", "", maskieren(aufsetzpunkt)] : [])].join("+") };
    return senden(s.dialog, [segment, ...(mitTan ? [hktan(s.dialog, "4", p.segment)] : [])]);
  };
  const gefunden: FintsDauerauftrag[] = [];
  // let: Antwort der laufenden Seite
  let antwort = await (weiter ? freigabeSenden(s, weiter.tan) : anfordern());
  // let: Zähler der Folgeseiten
  for (let seite = 0; ; seite++) {
    if (antwort.getHighestReturnCode() >= 9000) return ablehnung(s.dialog, antwort);
    if ([30, 3955, 3956, 3957].some((c) => antwort.hasReturnCode(c)) && antwort.findSegment("HITAN"))
      return { art: "tan", anfrage: tanAnfrage(s, antwort, p.segment) };
    gefunden.push(...antwort.findAllUnknownSegments("HICDB").flatMap((r) => lesen(r.rawData)));
    const aufsetzpunkt = antwort.getBankAnswers().find((a) => a.code === 3040)?.params?.[0];
    if (!aufsetzpunkt || seite >= SEITEN) return { art: "ok", wert: gefunden };
    antwort = await anfordern(aufsetzpunkt);
  }
}
