import { type BankAccount, type ElectronicStatement, type FinTSClient, StatementFormat } from "lib-fints";
import { fintsDay } from "./map.ts";
import { antwort, type FintsAntwort, type FintsWeiter } from "./sitzung.ts";
import { mitEingetippterTan } from "./tan-eintippen.ts";

/** Ein elektronischer Kontoauszug (HKEKA) als PDF */
export interface FintsKontoauszug {
  bytes: Uint8Array;
  /** YYYY-MM-DD; nennt die Bank keinen Zeitraum, der Tag der Erstellung als Ende */
  von: string | null;
  bis: string | null;
  /** „7/2026“, leer ohne Nummer */
  nummer: string;
}

/** So viele Auszüge holt ein Abruf höchstens; den Rest der nächste */
const HOECHSTENS = 24;

const istPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "%PDF";

export const fintsAuszuegeMoeglich = (client: FinTSClient, konto: BankAccount): boolean => client.canGetElectronicStatements(konto);

function lesen(s: ElectronicStatement): FintsKontoauszug {
  return {
    bytes: s.document,
    von: fintsDay(s.from) ?? null,
    bis: fintsDay(s.to) ?? fintsDay(s.date) ?? null,
    nummer: s.number ? `${s.number}${s.year ? `/${s.year}` : ""}` : "",
  };
}

/** Bereitliegende Kontoauszüge eines Kontos. Quittiert werden sie nicht: Im Online-Banking bleiben sie abrufbar */
export async function fintsKontoauszuege(client: FinTSClient, konto: BankAccount, weiter?: FintsWeiter): Promise<FintsAntwort<FintsKontoauszug[]>> {
  const auszuege: FintsKontoauszug[] = [];
  // let: Aufsetzpunkt der Bank, bis sie keinen weiteren nennt
  let response = weiter
    ? await mitEingetippterTan(client, weiter.tan, () => client.getElectronicStatementsWithTan(weiter.referenz, weiter.tan))
    : await client.getElectronicStatements(konto, { format: StatementFormat.PDF });
  while (response.success && !response.requiresTan) {
    auszuege.push(...(response.statements ?? []).map(lesen).filter((a) => istPdf(a.bytes)));
    if (!response.nextOffset || auszuege.length >= HOECHSTENS) break;
    response = await client.getElectronicStatements(konto, { format: StatementFormat.PDF, offset: response.nextOffset });
  }
  // Verlangt ein weiterer Teil eine eigene TAN, genügt, was schon da ist
  return auszuege.length > 0 ? { art: "ok", wert: auszuege } : antwort(client, response, () => auszuege);
}
