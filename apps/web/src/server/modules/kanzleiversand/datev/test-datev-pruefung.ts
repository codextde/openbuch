import type { IncomingMessage } from "node:http";
import type { Testauftrag, Testbeleg, Testmandant } from "./test-datev.ts";

/* Was DATEV an Belegen und Stapeln prüft, für die nachgebaute Schnittstelle in test-datev.ts */

export type Antwort = [status: number, inhalt: object | string, kopf?: Record<string, string>];
export interface Anfrage {
  method: string;
  pfad: string;
  params: URLSearchParams;
  kopf: IncomingMessage["headers"];
  koerper: Buffer;
}

export const dcoFehler = (status: number, code: string): Antwort => [
  status,
  code
    ? { error: `#${code}`, error_description: "restapi.Fault", request_id: "anfrage-1", error_uri: `https://apps.datev.de/knowledge/help/search?q=${code}` }
    : "",
];

const hilfedokument = (nummer: string) => `https://wissensplattform.apps.datev.de/help/document/${nummer}`;
export const problem = (status: number, nummer: string, elemente: { name: string; reason: string }[] = []): Antwort => [
  status,
  { type: hilfedokument(nummer), title: "Fehler", detail: "Einzelheiten", request_id: "anfrage-1", status, affected_elements: elemente },
];

const MB = 1024 * 1024;
const TYPEN: Record<string, [mime: string, beginn: string]> = {
  pdf: ["application/pdf", "%PDF"],
  png: ["image/png", "\x89PNG"],
  jpg: ["image/jpeg", "\xff\xd8\xff"],
  jpeg: ["image/jpeg", "\xff\xd8\xff"],
  xml: ["application/xml", "<"],
};

interface Teil {
  name: string;
  dateiname: string;
  typ: string;
  bytes: Buffer;
}

function teileAus({ kopf, koerper }: Anfrage): Teil[] {
  const grenze = /^multipart\/form-data; boundary=(.+)$/.exec(kopf["content-type"] ?? "")?.[1];
  if (!grenze) return [];
  const text = koerper.toString("latin1");
  return text
    .split(`--${grenze}`)
    .slice(1, -1)
    .map((roh) => {
      const [angaben = "", ...rest] = roh.slice(2, -2).split("\r\n\r\n");
      const utf8 = Buffer.from(angaben, "latin1").toString("utf8");
      const feld = (muster: RegExp) => muster.exec(utf8)?.[1] ?? "";
      return {
        ...{ name: feld(/ name="([^"]*)"/), dateiname: feld(/filename="([^"]*)"/), typ: feld(/Content-Type: ([^;\r]*)/i) },
        bytes: Buffer.from(rest.join("\r\n\r\n"), "latin1"),
      };
    });
}

const EBENEN = ["category", "folder", "register"] as const;

/** Die angenommene Datei oder die Ablehnung */
export function belegPruefen(anfrage: Anfrage, guid: string, formate: readonly string[], neu: boolean): Antwort | Omit<Testbeleg, "mandant"> {
  const teile = teileAus(anfrage);
  const datei = teile.find((t) => t.name === "file");
  const metadaten = teile.find((t) => t.name === "metadata");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(guid)) return dcoFehler(400, "DCO01234");
  if (!datei || !metadaten) return dcoFehler(400, "DCO01004");
  const angaben = ((): Record<string, string> | null => {
    try {
      return JSON.parse(metadaten.bytes.toString("utf8")) as Record<string, string>;
    } catch {
      return null;
    }
  })();
  if (!angaben) return dcoFehler(400, "DCO01217");
  const ebenen = EBENEN.filter((e) => angaben[e]);
  if (ebenen.length > 0 && ebenen.length < EBENEN.length) return dcoFehler(400, "DCO01017");
  if ((angaben.note ?? "").length > 255) return dcoFehler(400, "DCO01223");
  if ([...EBENEN, "document_type"].some((e) => (angaben[e] ?? "").length > 30)) return dcoFehler(400, "DCO01224");
  if (!/^[ &()+\-._0-9A-Za-zÀ-ÿ]{1,255}$/.test(datei.dateiname)) return dcoFehler(400, "DCO01222");
  const endung = datei.dateiname.split(".").at(-1)!.toLowerCase();
  if (!formate.includes(endung)) return dcoFehler(400, neu ? "DCO01215" : "DCO01015");
  if (datei.bytes.length > 20 * MB) return dcoFehler(400, neu ? "DCO01216" : "DCO01016");
  const typ = TYPEN[endung];
  if (!typ || datei.typ !== typ[0] || !datei.bytes.toString("latin1", 0, 64).startsWith(typ[1])) return dcoFehler(400, "DCO01219");
  return { angaben, dateiname: datei.dateiname, typ: datei.typ, bytes: datei.bytes };
}

const tag = (kompakt: string) => kompakt.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");

/** Felder der Kopfzeile, an denen DATEV den Stapel ablehnt */
function kopffehler(felder: string[], mandant: string, { jahre }: Testmandant) {
  const [berater, nummer] = mandant.split("-");
  const jahr = jahre.find((j) => j.von === tag(felder[12] ?? ""));
  return [
    ...(felder[0] === '"EXTF"' ? [] : [{ name: "DATEV Format Identifier", reason: "must be 'EXTF'" }]),
    ...(felder[2] === "21" && felder[3] === '"Buchungsstapel"' ? [] : [{ name: "Data category", reason: "must be 21" }]),
    ...(felder[10] === berater ? [] : [{ name: "Consultant number", reason: "does not match" }]),
    ...(felder[11] === nummer ? [] : [{ name: "Client number", reason: "does not match" }]),
    ...(jahr ? [] : [{ name: "FY Begin", reason: "does not match" }]),
    ...(!jahr || String(jahr.laenge) === felder[13] ? [] : [{ name: "G/L account number length", reason: "does not match" }]),
  ];
}

/** Der angelegte Auftrag oder die Ablehnung, bevor einer entsteht */
export function stapelPruefen({ kopf, koerper }: Anfrage, id: string, mandant: Testmandant): Antwort | Omit<Testauftrag, "id" | "mandant" | "am" | "warten"> {
  const dateiname = String(kopf.filename ?? "");
  const referenz = String(kopf["reference-id"] ?? "");
  if (kopf["content-type"] !== "application/octet-stream") return problem(415, "1008832");
  if (!/^EXTF_.{0,51}\.csv$/i.test(dateiname)) return problem(400, "1008831", [{ name: "Filename", reason: "invalid" }]);
  if (!/^[-0-9A-Za-zäöüÄÖÜß_. +?;]{1,254}$/.test(referenz)) return problem(400, "1008831", [{ name: "Reference-Id", reason: "invalid" }]);
  if (!kopf["client-application-version"]) return problem(400, "1008831", [{ name: "Client-Application-Version", reason: "missing" }]);
  if (koerper.length > 50 * MB) return problem(413, "1008833");
  const zeilen = koerper.toString("latin1").split("\r\n").filter(Boolean);
  const fehler = kopffehler((zeilen[0] ?? "").split(";"), id, mandant);
  const saetze = Math.max(zeilen.length - 2, 0);
  const abgelehnt = (nummer: string, elemente: object[] = []) => ({
    ...{ dateiname, referenz, bytes: koerper, saetze: 0, ergebnis: "failed" as const },
    details: { type: hilfedokument(nummer), title: "Fehler", detail: "Einzelheiten", affected_elements: elemente },
  });
  if (fehler.length > 0) return abgelehnt("1008834", fehler);
  if (saetze === 0) return abgelehnt("1008833");
  if (mandant.stapel === "fehler") return abgelehnt("1008838");
  return { dateiname, referenz, bytes: koerper, saetze: mandant.stapel === "teil" ? saetze - 1 : saetze, ergebnis: "succeeded", details: null };
}
