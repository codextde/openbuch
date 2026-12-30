/*
 * Umsatzsteuersätze der anderen EU-Länder für den One-Stop-Shop: vergleicht packages/core/src/eu-steuersaetze.ts mit der
 * „Taxes in Europe Database“ der EU-Kommission, für einen Tag im nächsten Quartal, damit angekündigte Änderungen vorher
 * auffallen.
 */
import { EU_ZIELLAENDER, euSteuersaetzeAm } from "../../packages/core/src/eu-steuersaetze.ts";
import { abrufen, befund, beschreibe, type Ergebnis, type Holen, LEER, SKILL_JAHRESWERTE, text, warnung } from "./abruf.ts";

export const TEDB_URL = "https://ec.europa.eu/taxation_customs/tedb/ws/VatRetrievalService";
const TYPEN = "urn:ec.europa.eu:taxud:tedb:services:v1:IVatRetrievalService";
const AKTION = "urn:ec.europa.eu:taxud:tedb:services:v1:VatRetrievalService/RetrieveVatRates";

/**
 * Sätze des Dienstes, die in OpenBuch fehlen dürfen, in Basispunkten: 7 % auf den Kanaren (außerhalb der EU-Umsatzsteuer),
 * 1,05 % und 8,5 % in den französischen Überseegebieten (ebenso), 0,9 % und 13 % auf Korsika nur für Schlachttiere, Theater,
 * Mineralöl und Ähnliches
 */
const OHNE_VERKAUF: Readonly<Record<string, readonly number[]>> = { ES: [700], FR: [90, 105, 850, 1300] };

/** Ermäßigte Sätze von Madeira und den Azoren, die der Dienst nicht nennt; er kennt nur ihre Regelsätze */
const NICHT_IM_DIENST: Readonly<Record<string, readonly number[]>> = { PT: [1200, 900, 400] };

/** Griechenland heißt in der EU-Umsatzsteuer EL */
const tedbLand = (land: string) => (land === "GR" ? "EL" : land);

const anfrage = (tag: string) =>
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="${TYPEN}" xmlns:t="${TYPEN}:types"><soapenv:Header/><soapenv:Body><urn:retrieveVatRatesReqMsg><t:memberStates>${EU_ZIELLAENDER.map(
    (land) => `<t:isoCode>${tedbLand(land)}</t:isoCode>`,
  ).join("")}</t:memberStates><t:from>${tag}</t:from><t:to>${tag}</t:to></urn:retrieveVatRatesReqMsg></soapenv:Body></soapenv:Envelope>`;

/** Sätze über null je Land aus der Antwort des Dienstes, aufsteigend in Basispunkten */
export function tedbSaetze(xml: string): Map<string, number[]> {
  const saetze = new Map<string, Set<number>>();
  for (const block of xml.match(/<vatRateResults>[\s\S]*?<\/vatRateResults>/g) ?? []) {
    const land = /<memberState>([A-Z]{2})<\/memberState>/.exec(block)?.[1];
    const wert = /<rate>[\s\S]*?<value>([\d.]+)<\/value>/.exec(block)?.[1];
    const satz = Math.round(Number(wert ?? 0) * 100);
    if (!land || satz === 0) continue;
    const key = land === "EL" ? "GR" : land;
    saetze.set(key, (saetze.get(key) ?? new Set()).add(satz));
  }
  return new Map([...saetze].map(([land, werte]) => [land, [...werte].sort((a, b) => a - b)]));
}

const prozent = (saetze: readonly number[]) => (saetze.length > 0 ? saetze.map((s) => `${s / 100} %`).join(", ") : "keine");

export async function pruefeEuSaetze(heute: Date, holen: Holen): Promise<Ergebnis> {
  const tag = new Date(heute.getTime() + 60 * 86_400_000).toISOString().slice(0, 10);
  const a = await abrufen(holen, TEDB_URL, { method: "POST", headers: { "Content-Type": "text/xml;charset=UTF-8", SOAPAction: AKTION }, body: anfrage(tag) });
  if (a.art === "fehler" || a.status !== 200) return warnung(`EU-Umsatzsteuersätze: ${TEDB_URL} nicht erreichbar (${beschreibe(a)})`);
  const amtlich = tedbSaetze(text(a));
  const fehlend = EU_ZIELLAENDER.filter((land) => !amtlich.has(land));
  if (fehlend.length > 0) return warnung(`EU-Umsatzsteuersätze: Die Antwort des Dienstes nennt keine Sätze für ${fehlend.join(", ")}`);
  const zeilen = EU_ZIELLAENDER.flatMap((land) => {
    const vergleichbar = (satz: number) => !OHNE_VERKAUF[land]?.includes(satz) && !NICHT_IM_DIENST[land]?.includes(satz);
    const hier = euSteuersaetzeAm(land, tag)
      .map((s) => s.satz)
      .filter(vergleichbar);
    const dort = amtlich.get(land)!.filter(vergleichbar);
    const neu = dort.filter((satz) => !hier.includes(satz));
    const weg = hier.filter((satz) => !dort.includes(satz));
    return neu.length + weg.length > 0 ? [`- ${land}: neu ${prozent(neu)}, entfallen ${prozent(weg)}`] : [];
  });
  if (zeilen.length === 0) return LEER;
  return befund({
    schluessel: `eu-saetze-${tag.slice(0, 7)}`,
    titel: "Umsatzsteuersätze anderer EU-Länder haben sich geändert",
    text: [
      `Die „Taxes in Europe Database“ der EU-Kommission nennt für den ${tag} andere Sätze als \`packages/core/src/eu-steuersaetze.ts\`:`,
      "",
      ...zeilen,
      "",
      `Tag der Änderung auf https://ec.europa.eu/taxation_customs/tedb/ nachsehen und den Satz mit „von“ und „bis“ eintragen. Betrifft Rechnungen und Meldung im One-Stop-Shop. Schritte in [Skill jahreswerte](${SKILL_JAHRESWERTE}).`,
    ].join("\n"),
  });
}
