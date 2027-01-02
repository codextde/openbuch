import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { kalenderjahrZeitraum } from "@haben/core";
import type { DatevUmgebung } from "../../../db/openbuch/datev-verbindung.ts";
import { type Anfrage, type Antwort, belegPruefen, dcoFehler, problem, stapelPruefen } from "./test-datev-pruefung.ts";

/*
 * DATEV zum Testen nachgebaut, nach den öffentlichen Beschreibungen auf developer.datev.de: Anmeldung, Mandanten, Belegbilder und
 * Buchungsstapel, je einmal für Produktion und Testumgebung. Prüft Client, Weiterleitung, PKCE, nonce, Rechte, Kopf und Inhalt jeder
 * Anfrage und kann jede Störung nachstellen. Nichts davon verlässt den Rechner.
 */

export const TESTCLIENT = { clientId: "client-datev-1", clientSecret: "schluessel-datev-1" };
const REDIRECT = /\/api\/kanzlei\/datev\/callback$/;

export interface Testmandant {
  name: string;
  /** Namen der Dienste, die die Kanzlei freigeschaltet hat */
  dienste: string[];
  belegeOnline: boolean;
  jahre: { von: string; bis: string; laenge: number; rahmen: number }[];
  /** Die neue Fassung von Belege online nimmt weniger Formate und hat eigene Fehlerkennungen */
  neu: boolean;
  /** Wie Stapel enden: angenommen, immer abgelehnt oder mit weniger Buchungssätzen als gesendet */
  stapel: "ok" | "fehler" | "teil";
}

export interface Testauftrag {
  id: string;
  mandant: string;
  referenz: string;
  dateiname: string;
  /** Wann DATEV die Datei bekam */
  am: Date;
  bytes: Buffer;
  /** So oft antwortet DATEV noch mit „pending“ */
  warten: number;
  ergebnis: "succeeded" | "failed";
  /** null: DATEV nennt keine Zahl */
  saetze: number | null;
  /** DATEV nennt ihn noch nicht in seiner Liste */
  versteckt?: boolean;
  details: object | null;
}

export interface Testbeleg {
  mandant: string;
  angaben: Record<string, string>;
  dateiname: string;
  typ: string;
  bytes: Buffer;
}

/** Trifft die nächsten `mal` Anfragen, deren „METHODE Pfad“ passt */
export interface Stoerung {
  passt: RegExp;
  mal: number;
  /** `antwort`: statt der echten. `stumm`: Verbindung bricht ab, vor der Arbeit. `verloren`: erst nach getaner Arbeit */
  art: "antwort" | "stumm" | "verloren";
  antwort?: Antwort;
}

interface Sitzung {
  umgebung: DatevUmgebung;
  mandant: string;
  rechte: string[];
  zugriff: string;
  refresh: string;
  beendet: boolean;
}

export interface Testdatev {
  url: string;
  mandanten: Map<string, Testmandant>;
  belege: Map<string, Testbeleg>;
  auftraege: Testauftrag[];
  /** „METHODE Pfad“ jeder Anfrage */
  anfragen: string[];
  erneuerungen: number;
  widerrufen: string[];
  stoerungen: Stoerung[];
  /** Fehler auf der Anmeldeseite statt eines Codes */
  ablehnung: { error: string; beschreibung: string } | null;
  falscheNonce: boolean;
  /** Warteschritte neuer Aufträge */
  warten: number;
  /** Zugriffstokens laufen sofort ab, die Anmeldung gilt weiter */
  abgelaufen(): void;
  /** Die Anmeldung ist bei DATEV beendet */
  beendet(): void;
  sitzungen: Sitzung[];
  leeren(): void;
  schliessen(): Promise<void>;
}

const jahr = (von: string, bis: string, laenge = 4, rahmen = 3) => ({ von, bis, laenge, rahmen });
const DIENSTE = ["Buchungsdatenservice", "Belegbilderservice"];
const normal = (name: string, werte: Partial<Testmandant> = {}): Testmandant => ({
  ...{ name, dienste: DIENSTE, belegeOnline: true, neu: true, stapel: "ok" },
  jahre: [2024, 2025, 2026, 2027].map(kalenderjahrZeitraum).map(({ von, bis }) => jahr(von, bis)),
  ...werte,
});
/** Nummern wie die Testmandanten von DATEV: 1 geht, 2 scheitert beim Stapel, 3 hat den Dienst nicht */
const MANDANTEN = (): [string, Testmandant][] => [
  ["455148-1", normal("Muster GmbH 1")],
  ["455148-2", normal("Muster GmbH 2", { stapel: "fehler" })],
  ["455148-3", normal("Muster GmbH 3", { dienste: ["Belegbilderservice"] })],
  ["455148-4", normal("Muster GmbH 4", { belegeOnline: false })],
  ["455148-5", normal("Muster GmbH 5", { jahre: [jahr("2026-01-01", "2026-12-31", 6, 4)] })],
  ["29098-55003", normal("Echte GmbH")],
];

const neu = () => randomBytes(12).toString("hex");
const idToken = (claims: object) => ["{}", JSON.stringify(claims), ""].map((teil) => Buffer.from(teil).toString("base64url")).join(".");
const umgebungAus = (pfad: string): DatevUmgebung => (/openidsandbox|zugang-sandbox|platform-sandbox/.test(pfad) ? "sandbox" : "produktion");

function anmeldung(datev: Testdatev) {
  const codes = new Map<string, { params: URLSearchParams; umgebung: DatevUmgebung }>();
  const basicPasst = (kopf: IncomingMessage["headers"]) =>
    kopf.authorization === `Basic ${Buffer.from(`${TESTCLIENT.clientId}:${TESTCLIENT.clientSecret}`).toString("base64")}`;

  function anmelden({ pfad, params }: Anfrage): Antwort {
    const wert = (name: string) => params.get(name) ?? "";
    const scope = wert("scope").split(" ");
    const gueltig =
      wert("client_id") === TESTCLIENT.clientId &&
      wert("response_type") === "code" &&
      REDIRECT.test(wert("redirect_uri")) &&
      wert("code_challenge_method") === "S256" &&
      wert("code_challenge").length === 43 &&
      wert("state").length >= 20 &&
      wert("nonce").length >= 20 &&
      ["openid", "offline_access"].every((s) => scope.includes(s)) &&
      scope.some((s) => /^datev:iam:client:\d+-\d+$/.test(s));
    if (!gueltig) return [400, "Ungültige Anfrage an die Anmeldung"];
    const ziel = new URL(wert("redirect_uri"));
    ziel.searchParams.set("state", wert("state"));
    if (datev.ablehnung) {
      ziel.searchParams.set("error", datev.ablehnung.error);
      ziel.searchParams.set("error_description", datev.ablehnung.beschreibung);
    } else {
      const code = neu();
      codes.set(code, { params, umgebung: umgebungAus(pfad) });
      ziel.searchParams.set("code", code);
    }
    return [302, "", { location: ziel.href }];
  }

  const gib = (sitzung: Sitzung, mehr: object = {}): Antwort => {
    Object.assign(sitzung, { zugriff: neu(), refresh: neu() });
    return [200, { access_token: sitzung.zugriff, token_type: "Bearer", expires_in: 900, refresh_token: sitzung.refresh, ...mehr }];
  };

  function tauschen({ pfad, kopf, koerper }: Anfrage): Antwort {
    const body = new URLSearchParams(koerper.toString("utf8"));
    if (!basicPasst(kopf) || body.has("client_secret")) return [401, { error: "invalid_client", error_description: "Client authentication failed" }];
    const umgebung = umgebungAus(pfad);
    if (body.get("grant_type") === "refresh_token") {
      const sitzung = datev.sitzungen.find((s) => s.refresh === body.get("refresh_token") && s.umgebung === umgebung);
      if (sitzung && !sitzung.beendet) {
        datev.erneuerungen++;
        verbraucht.set(sitzung.refresh, sitzung);
        return gib(sitzung);
      }
      // Ein schon benutzter Refresh-Token beendet die ganze Anmeldung
      const alt = verbraucht.get(body.get("refresh_token") ?? "");
      if (alt) alt.beendet = true;
      return [400, { error: "invalid_grant", error_description: "The refresh token is invalid or expired" }];
    }
    const offen = codes.get(body.get("code") ?? "");
    codes.delete(body.get("code") ?? "");
    const verifier = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    const passt =
      offen?.umgebung === umgebung && offen.params.get("code_challenge") === verifier && offen.params.get("redirect_uri") === body.get("redirect_uri");
    if (!offen || !passt) return [400, { error: "invalid_grant", error_description: "Invalid code" }];
    const rechte = offen.params.get("scope")!.split(" ");
    const mandant = rechte.find((s) => s.startsWith("datev:iam:client:"))!.slice(17);
    const sitzung: Sitzung = { umgebung, mandant, rechte, zugriff: "", refresh: "", beendet: false };
    datev.sitzungen.push(sitzung);
    const nonce = datev.falscheNonce ? "eine-ganz-andere-nonce" : offen.params.get("nonce");
    return gib(sitzung, { id_token: idToken({ nonce, aud: TESTCLIENT.clientId, sub: "person-1" }) });
  }

  const verbraucht = new Map<string, Sitzung>();

  function widerrufen({ kopf, koerper }: Anfrage): Antwort {
    const body = new URLSearchParams(koerper.toString("utf8"));
    if (!basicPasst(kopf)) return [401, { error: "invalid_client" }];
    if (!["access_token", "refresh_token"].includes(body.get("token_type_hint") ?? "")) return [400, { error: "invalid_request" }];
    const sitzung = datev.sitzungen.find((s) => [s.refresh, s.zugriff].includes(body.get("token") ?? ""));
    if (sitzung) sitzung.beendet = true;
    datev.widerrufen.push(body.get("token_type_hint")!);
    return [200, ""];
  }

  return { anmelden, tauschen, widerrufen };
}

const abgelehnt401: Antwort = [401, { error: "invalid_token", error_description: "The access token is invalid or expired" }];

function mandantenschnittstelle({ pfad }: Anfrage, mandant: Testmandant, id: string): Antwort {
  if (!/\/clients\/[\d-]+$/.test(pfad)) return [404, ""];
  const scopes: Record<string, string[]> = {
    Buchungsdatenservice: ["datev:accounting:extf-files-import", "accounting:documents"],
    Belegbilderservice: ["accounting:documents"],
  };
  const [berater, nummer] = id.split("-").map(Number);
  const services = mandant.dienste.map((name) => ({ name, scopes: scopes[name] ?? [] }));
  return [200, { client_number: nummer, consultant_number: berater, id, name: mandant.name, services }];
}

function belegschnittstelle(datev: Testdatev, anfrage: Anfrage, mandant: Testmandant, id: string): Antwort {
  const { method, pfad } = anfrage;
  const weg = pfad.split(`/clients/${id}`)[1] ?? "";
  if (method === "GET" && weg === "") {
    const information = mandant.jahre.map((j) => ({
      ...{ fiscal_year_start: `${j.von}T00:00:00.000+0000`, fiscal_year_end: `${j.bis}T00:00:00.000+0000`, account_length: j.laenge },
      datev_chart_of_accounts: j.rahmen,
    }));
    return [200, { id, name: mandant.name, is_document_management_available: String(mandant.belegeOnline), basic_accounting_information: information }];
  }
  if (!mandant.belegeOnline) return dcoFehler(400, "DCO01019");
  const formate = mandant.neu ? ["gif", "jpeg", "jpg", "png", "tif", "tiff", "xml", "pdf"] : ["bmp", "csv", "doc", "gif", "jpeg", "jpg", "pdf", "png", "xml"];
  if (method === "GET" && weg === "/duo-version")
    return [200, { allowed_file_extensions: formate, allowed_staple_file_extensions: mandant.neu ? [] : formate, staple_logic: "logically" }];
  if (method === "GET" && weg === "/document-types")
    return [
      200,
      [
        { name: "Rechnungseingang", category: "invoices_received", debit_credit_identifier: "debit" },
        { name: "Rechnungsausgang", category: "outgoing_invoices", debit_credit_identifier: "credit" },
        { name: "Kasse", category: "other_documents", debit_credit_identifier: "debit" },
        { name: "Sonstige", category: "other_documents", debit_credit_identifier: "debit" },
      ],
    ];
  const guid = /^\/documents\/([0-9a-f-]{36})$/i.exec(weg)?.[1];
  if (method !== "PUT" || !guid) return [404, ""];
  const geprueft = belegPruefen(anfrage, guid, formate, mandant.neu);
  if (Array.isArray(geprueft)) return geprueft;
  if (datev.belege.has(guid.toLowerCase())) return dcoFehler(409, "DCO01012");
  datev.belege.set(guid.toLowerCase(), { mandant: id, ...geprueft });
  return [201, { id: guid, files: [{ name: geprueft.dateiname, size: geprueft.bytes.length }], document_type: geprueft.angaben.document_type ?? null }];
}

function auftragJson(a: Testauftrag) {
  const fertig = a.warten <= 0;
  return {
    ...{ id: a.id, filename: a.dateiname, reference_id: a.referenz, data_category_id: 21, client_application_display_name: "OpenBuch" },
    ...{ result: fertig ? a.ergebnis : "pending", timestamp: a.am.toISOString() },
    ...(fertig ? { number_of_accounting_records: a.saetze, validation_details: a.details } : {}),
  };
}

function stapelschnittstelle(datev: Testdatev, anfrage: Anfrage, mandant: Testmandant, id: string, rechte: readonly string[]): Antwort {
  const { method, pfad, params } = anfrage;
  const weg = pfad.split(`/clients/${id}`)[1] ?? "";
  if (!rechte.includes("datev:accounting:extf-files-import") || !mandant.dienste.includes("Buchungsdatenservice")) return problem(403, "1008829");
  if (method === "POST" && weg === "/extf-files/import") {
    const geprueft = stapelPruefen(anfrage, id, mandant);
    if (Array.isArray(geprueft)) return geprueft;
    const auftrag: Testauftrag = { id: randomUUID(), mandant: id, am: new Date(), warten: datev.warten, ...geprueft };
    datev.auftraege.push(auftrag);
    return [202, "", { location: `/clients/${id}/extf-files/jobs/${auftrag.id}`, "retry-after": "5" }];
  }
  const eigene = datev.auftraege.filter((a) => a.mandant === id);
  if (method === "GET" && weg === "/extf-files/jobs") {
    const [ab, hoechstens] = [Number(params.get("skip") ?? 0), Number(params.get("top") ?? 100)];
    if (hoechstens > 100) return problem(400, "1008831");
    const genannt = eigene.filter((a) => !a.versteckt);
    return [200, genannt.slice(ab, ab + hoechstens).map(auftragJson), { "total-items": String(genannt.length) }];
  }
  const auftrag = eigene.find((a) => weg === `/extf-files/jobs/${a.id}`);
  if (method !== "GET" || !auftrag) return [404, ""];
  const antwort = auftragJson(auftrag);
  auftrag.warten--;
  return [200, antwort];
}

function schnittstelle(datev: Testdatev, anfrage: Anfrage): Antwort {
  const { pfad, kopf } = anfrage;
  if (kopf["x-datev-client-id"] !== TESTCLIENT.clientId) return [401, { error: "invalid_client" }];
  const token = /^Bearer (.+)$/.exec(kopf.authorization ?? "")?.[1];
  const sitzung = datev.sitzungen.find((s) => s.zugriff === token && !s.beendet && s.umgebung === umgebungAus(pfad));
  if (!sitzung) return abgelehnt401;
  if (pfad.endsWith("/userinfo")) return [200, { sub: "person-1", name: "Erika Mustermann", given_name: "Erika", family_name: "Mustermann" }];
  const id = /\/clients\/(\d+-\d+)/.exec(pfad)?.[1] ?? "";
  const mandant = datev.mandanten.get(id);
  if (pfad.startsWith("/accounting-documents/")) {
    if (!sitzung.rechte.includes("accounting:clients:read")) return dcoFehler(403, "DCO01005");
    if (!mandant) return dcoFehler(404, "");
    return sitzung.mandant === id ? belegschnittstelle(datev, anfrage, mandant, id) : [403, ""];
  }
  if (!mandant) return [404, ""];
  if (sitzung.mandant !== id) return problem(403, "1008829");
  if (pfad.startsWith("/accounting-clients/"))
    return sitzung.rechte.includes("datev:accounting:clients") ? mandantenschnittstelle(anfrage, mandant, id) : problem(403, "1008829");
  return stapelschnittstelle(datev, anfrage, mandant, id, sitzung.rechte);
}

const einlesen = async (req: IncomingMessage) => {
  const teile: Buffer[] = [];
  for await (const teil of req) teile.push(teil as Buffer);
  return Buffer.concat(teile);
};

export async function starteDatevServer(port = 0): Promise<Testdatev> {
  const datev = { sitzungen: [] as Sitzung[] } as Testdatev;
  datev.leeren = () =>
    void Object.assign(datev, {
      ...{ mandanten: new Map(MANDANTEN()), belege: new Map(), auftraege: [], anfragen: [], erneuerungen: 0, widerrufen: [], stoerungen: [] },
      ...{ ablehnung: null, falscheNonce: false, warten: 0, sitzungen: [] },
    });
  datev.leeren();
  datev.abgelaufen = () => {
    for (const s of datev.sitzungen) s.zugriff = neu();
  };
  datev.beendet = () => {
    for (const s of datev.sitzungen) s.beendet = true;
  };
  const { anmelden, tauschen, widerrufen } = anmeldung(datev);
  const antworte = (anfrage: Anfrage): Antwort => {
    const { pfad, method } = anfrage;
    if (pfad.endsWith("/authorize")) return anmelden(anfrage);
    if (method === "POST" && pfad.endsWith("/token")) return tauschen(anfrage);
    if (method === "POST" && pfad.endsWith("/revoke")) return widerrufen(anfrage);
    return schnittstelle(datev, anfrage);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const anfrage: Anfrage = { method: req.method!, pfad: url.pathname, params: url.searchParams, kopf: req.headers, koerper: await einlesen(req) };
    const weg = `${anfrage.method} ${anfrage.pfad}`;
    datev.anfragen.push(weg);
    const stoerung = datev.stoerungen.find((s) => s.mal > 0 && s.passt.test(weg));
    if (stoerung) stoerung.mal--;
    if (stoerung?.art === "stumm") return void req.socket.destroy();
    const [status, inhalt, kopf = {}] = stoerung?.antwort ?? antworte(anfrage);
    if (stoerung?.art === "verloren") return void req.socket.destroy();
    const text = typeof inhalt === "string" ? inhalt : JSON.stringify(inhalt);
    res.writeHead(status, { "content-type": "application/json;charset=utf-8", "x-global-transaction-id": neu(), "v-cap-request-id": neu(), ...kopf });
    res.end(text);
  });
  await new Promise<void>((fertig) => server.listen(port, "127.0.0.1", fertig));
  datev.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  datev.schliessen = () => new Promise((fertig) => void server.close(() => fertig()));
  return datev;
}
