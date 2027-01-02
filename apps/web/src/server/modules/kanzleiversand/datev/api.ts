import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { readAppVersion } from "../../../db/app-version.ts";
import type { DatevDienst, DatevUmgebung, Mandantenpruefung } from "../../../db/openbuch/datev-verbindung.ts";
import { alsFehler, codeAus, type DatevFehler, felderText, hilfeseite, ohneAntwort, textZu } from "./fehler.ts";
import { ABGELAUFEN, alsEntzogen, DatevError, NichtVerbunden, verbindung, zugriffstoken } from "./konto.ts";
import { type Antwort, KeineAntwort, sende, type Vermerk } from "./protokoll.ts";
import { adressen } from "./umgebung.ts";

/*
 * Die drei Schnittstellen von DATEV, nach ihren öffentlichen Beschreibungen auf developer.datev.de: accounting-clients 2.0,
 * accounting-documents 2.0 (Belegbilder) und accounting-extf-files 3.0 (Buchungsstapel).
 */

export interface Zugang {
  umgebung: DatevUmgebung;
  clientId: string;
  /** Zugriffstoken; `abgelehnt` nimmt DATEV nicht mehr an */
  token: (abgelehnt?: string) => Promise<string>;
}

export type Ergebnis<T> = { ok: true; daten: T } | { ok: false; fehler: DatevFehler };

export async function zugangVon(umgebung: DatevUmgebung): Promise<Zugang> {
  const row = await verbindung(umgebung);
  if (!row?.mandant || row.entzogenAm) throw new NichtVerbunden(ABGELAUFEN);
  return { umgebung, clientId: row.clientId, token: (abgelehnt) => zugriffstoken(umgebung, abgelehnt) };
}

interface Anfrage {
  methode?: string;
  kopf?: Record<string, string>;
  koerper?: Uint8Array;
  vermerk?: Vermerk;
  fristMs?: number;
}

const ohneToken = (error: unknown): DatevFehler => {
  if (error instanceof NichtVerbunden) return { art: "anmeldung", status: null, code: "Anmeldung", text: error.message, hilfe: null, warten: null };
  if (error instanceof DatevError) return { art: "gebremst", status: null, code: "Anmeldung", text: error.message, hilfe: null, warten: null };
  throw error;
};

/** Bei 401 einmal mit neuem Token: DATEV hat die erste Anfrage dann nicht angenommen */
async function anfrage(
  zugang: Zugang,
  url: string,
  { methode = "GET", kopf = {}, koerper, vermerk = "fehler", fristMs }: Anfrage = {},
): Promise<Ergebnis<Antwort>> {
  const mit = (token: string) =>
    sende(
      zugang.umgebung,
      url,
      {
        method: methode,
        headers: { accept: "application/json", "user-agent": "OpenBuch", ...kopf, "x-datev-client-id": zugang.clientId, authorization: `Bearer ${token}` },
        ...(koerper ? { body: new Uint8Array(koerper) } : {}),
      },
      vermerk,
      fristMs,
    );
  // let: das Token, mit dem DATEV die Anfrage zuletzt gesehen hat
  let token: string;
  try {
    token = await zugang.token();
  } catch (error) {
    return { ok: false, fehler: ohneToken(error) };
  }
  try {
    const erste = await mit(token);
    if (erste.status !== 401) return erste.status < 300 ? { ok: true, daten: erste } : { ok: false, fehler: alsFehler(erste) };
    try {
      token = await zugang.token(token);
    } catch (error) {
      return { ok: false, fehler: ohneToken(error) };
    }
    const zweite = await mit(token);
    if (zweite.status !== 401) return zweite.status < 300 ? { ok: true, daten: zweite } : { ok: false, fehler: alsFehler(zweite) };
  } catch (error) {
    if (error instanceof KeineAntwort) return { ok: false, fehler: ohneAntwort() };
    throw error;
  }
  await alsEntzogen(zugang.umgebung);
  return { ok: false, fehler: ohneToken(new NichtVerbunden(ABGELAUFEN)) };
}

async function lies<T>(zugang: Zugang, url: string, schema: z.ZodType<T>, wie?: Anfrage): Promise<Ergebnis<{ inhalt: T; kopf: Headers }>> {
  const ergebnis = await anfrage(zugang, url, wie);
  if (!ergebnis.ok) return ergebnis;
  try {
    return { ok: true, daten: { inhalt: schema.parse(JSON.parse(ergebnis.daten.text)), kopf: ergebnis.daten.kopf } };
  } catch {
    return {
      ok: false,
      fehler: { ...ohneAntwort(), code: "Antwort", text: "Die Antwort von DATEV ist nicht lesbar. OpenBuch versucht es später von selbst." },
    };
  }
}

const zahl = z.coerce.number().int().nullable().catch(null);
const tag = z.string().transform((wert) => wert.slice(0, 10));
const mandantSchema = z.object({
  name: z.string().catch(""),
  services: z.array(z.object({ name: z.string().catch(""), scopes: z.array(z.string()).catch([]) })).catch([]),
});
const belegeSchema = z.object({
  name: z.string().catch(""),
  is_document_management_available: z.union([z.boolean(), z.string().transform((wert) => wert === "true")]).catch(false),
  basic_accounting_information: z
    .array(z.object({ fiscal_year_start: tag, fiscal_year_end: tag, account_length: zahl, datev_chart_of_accounts: zahl }))
    .catch([]),
});
const versionSchema = z.object({ allowed_file_extensions: z.array(z.string().transform((wert) => wert.toLowerCase())) });
const belegtypSchema = z.array(z.object({ name: z.string(), category: z.string().catch("") }));

/** Was DATEV zum Mandanten sagt; wirft mit dem Grund. Die erste Antwort zeigt zugleich, dass die Rechte stimmen */
export async function liesMandant(zugang: Zugang, mandant: string, dienst: DatevDienst): Promise<Mandantenpruefung> {
  const { mandanten, belege } = adressen(zugang.umgebung);
  const oder = <T>(ergebnis: Ergebnis<{ inhalt: T }>): T => {
    if (ergebnis.ok) return ergebnis.daten.inhalt;
    throw new (ergebnis.fehler.art === "anmeldung" ? NichtVerbunden : DatevError)(ergebnis.fehler.text);
  };
  const dienste = dienst === "buchungen" ? oder(await lies(zugang, `${mandanten}/clients/${mandant}`, mandantSchema)) : null;
  const ordner = oder(await lies(zugang, `${belege}/clients/${mandant}`, belegeSchema));
  const gibtBelege = ordner.is_document_management_available;
  const version = gibtBelege ? oder(await lies(zugang, `${belege}/clients/${mandant}/duo-version`, versionSchema)) : null;
  const typen = gibtBelege && dienst === "belege" ? oder(await lies(zugang, `${belege}/clients/${mandant}/document-types`, belegtypSchema)) : [];
  return {
    name: dienste?.name || ordner.name || mandant,
    dienste: dienste?.services ?? null,
    belegeOnline: gibtBelege,
    jahre: ordner.basic_accounting_information.map((j) => ({
      ...{ von: j.fiscal_year_start, bis: j.fiscal_year_end, kontenlaenge: j.account_length, rahmen: j.datev_chart_of_accounts },
    })),
    endungen: version?.allowed_file_extensions ?? [],
    belegtypen: typen.map((t) => ({ name: t.name, kategorie: t.category })),
  };
}

export interface Belegbild {
  guid: string;
  /** Nur Zeichen, die DATEV im Namen erlaubt (belege.ts) */
  dateiname: string;
  mimeType: string;
  bytes: Uint8Array;
  angaben: Record<string, string>;
}

/** Ein Beleg unter unserer GUID. Kennt DATEV sie schon, antwortet es mit 409: Er liegt dort */
export async function sendeBeleg(zugang: Zugang, mandant: string, { guid, dateiname, mimeType, bytes, angaben }: Belegbild): Promise<Ergebnis<null>> {
  const grenze = `openbuch-${randomBytes(12).toString("hex")}`;
  const teil = (kopf: string) => `--${grenze}\r\n${kopf}\r\n\r\n`;
  const koerper = Buffer.concat([
    Buffer.from(teil(`Content-Disposition: form-data; name="metadata"\r\nContent-Type: application/json; charset=utf-8`) + JSON.stringify(angaben)),
    Buffer.from(`\r\n${teil(`Content-Disposition: form-data; name="file"; filename="${dateiname}"\r\nContent-Type: ${mimeType}`)}`),
    bytes,
    Buffer.from(`\r\n--${grenze}--\r\n`),
  ]);
  const ergebnis = await anfrage(zugang, `${adressen(zugang.umgebung).belege}/clients/${mandant}/documents/${guid}`, {
    ...{ methode: "PUT", kopf: { "content-type": `multipart/form-data; boundary=${grenze}` }, koerper, fristMs: 180_000 },
  });
  return ergebnis.ok ? { ok: true, daten: null } : ergebnis;
}

const elemente = z.array(z.object({ name: z.string().catch(""), reason: z.string().catch("") })).catch([]);
const auftragSchema = z.object({
  id: z.string().min(1),
  filename: z.string().catch(""),
  timestamp: z.coerce.date().nullable().catch(null),
  reference_id: z.string().catch(""),
  result: z.string().catch("pending"),
  number_of_accounting_records: zahl,
  validation_details: z
    .object({ type: z.string().catch(""), affected_elements: elemente })
    .nullable()
    .catch(null),
});

export interface Auftrag {
  id: string;
  referenz: string;
  dateiname: string;
  /** Wann DATEV die Datei bekam; null = nicht genannt */
  am: Date | null;
  stand: "laeuft" | "angenommen" | "abgelehnt";
  /** So viele Buchungssätze hat DATEV übernommen; null = nicht genannt */
  saetze: number | null;
  grund: { code: string; text: string; hilfe: string | null } | null;
}

function alsAuftrag({
  id,
  filename,
  timestamp,
  reference_id,
  result,
  number_of_accounting_records,
  validation_details: d,
}: z.output<typeof auftragSchema>): Auftrag {
  const code = d ? codeAus({ error: "", type: d.type }) : "";
  const text = (textZu(code) ?? "DATEV hat den Stapel abgelehnt. Die Kanzlei sieht in DATEV, warum.") + felderText(d?.affected_elements ?? []);
  return {
    ...{ id, referenz: reference_id.toLowerCase(), dateiname: filename, am: timestamp, saetze: number_of_accounting_records },
    stand: result === "succeeded" ? "angenommen" : result === "failed" ? "abgelehnt" : "laeuft",
    grund: result === "failed" ? { code, text, hilfe: d ? hilfeseite(d.type) : null } : null,
  };
}

/** Weg des Auftrags aus dem Kopf Location, nur unter der eigenen Adresse; DATEV nennt ihn mal ganz, mal ab der Schnittstelle */
function auftragsweg(umgebung: DatevUmgebung, mandant: string, location: string | null): string | null {
  const basis = adressen(umgebung).stapel;
  const weg = location?.startsWith(basis) ? location.slice(basis.length) : location;
  return weg && new RegExp(`^/clients/${mandant}/extf-files/(import/)?jobs/[\\w-]+$`).test(weg) ? weg : null;
}

/** Nimmt DATEV den Stapel an, läuft dort ein Auftrag; `weg` ist seine Adresse, null = DATEV nennt sie nicht */
export async function sendeStapel(zugang: Zugang, mandant: string, stapel: { bytes: Uint8Array; dateiname: string; referenz: string }) {
  const ergebnis = await anfrage(zugang, `${adressen(zugang.umgebung).stapel}/clients/${mandant}/extf-files/import`, {
    methode: "POST",
    kopf: {
      "content-type": "application/octet-stream",
      filename: stapel.dateiname,
      "reference-id": stapel.referenz,
      "client-application-version": readAppVersion() ?? "0",
    },
    ...{ koerper: stapel.bytes, vermerk: "immer", fristMs: 180_000 },
  });
  if (!ergebnis.ok) return ergebnis;
  const { kopf } = ergebnis.daten;
  const warten = Number(kopf.get("retry-after") ?? Number.NaN);
  return { ok: true as const, daten: { weg: auftragsweg(zugang.umgebung, mandant, kopf.get("location")), warten: Number.isFinite(warten) ? warten : null } };
}

export async function liesAuftrag(zugang: Zugang, weg: string): Promise<Ergebnis<Auftrag>> {
  const ergebnis = await lies(zugang, `${adressen(zugang.umgebung).stapel}${weg}`, auftragSchema, { vermerk: "immer" });
  return ergebnis.ok ? { ok: true, daten: alsAuftrag(ergebnis.daten.inhalt) } : ergebnis;
}

const JE_SEITE = 100;
const MAX_SEITEN = 30;

/** Alle Aufträge des Mandanten. `ganz`: Die Liste war vollständig, nur dann heißt „nicht gefunden“ auch „nicht darin“ */
export async function listeAuftraege(zugang: Zugang, mandant: string): Promise<Ergebnis<{ auftraege: Auftrag[]; ganz: boolean }>> {
  const auftraege: Auftrag[] = [];
  const gesehen = new Set<string>();
  for (const seite of Array.from({ length: MAX_SEITEN }, (_, i) => i)) {
    const url = `${adressen(zugang.umgebung).stapel}/clients/${mandant}/extf-files/jobs?skip=${seite * JE_SEITE}&top=${JE_SEITE}`;
    const ergebnis = await lies(zugang, url, z.array(auftragSchema), { vermerk: "fehler" });
    if (!ergebnis.ok) return ergebnis;
    const { inhalt, kopf } = ergebnis.daten;
    const neu = inhalt.filter((a) => !gesehen.has(a.id));
    for (const a of neu) gesehen.add(a.id);
    auftraege.push(...neu.map(alsAuftrag));
    const gesamt = Number(kopf.get("total-items") ?? Number.NaN);
    if (Number.isFinite(gesamt) ? gesehen.size >= gesamt : inhalt.length < JE_SEITE) return { ok: true, daten: { auftraege, ganz: true } };
    if (neu.length === 0) break;
  }
  return { ok: true, daten: { auftraege, ganz: false } };
}

const personSchema = z.object({ name: z.string().catch(""), given_name: z.string().catch(""), family_name: z.string().catch("") });

/** Voller Name der Person, die sich angemeldet hat */
export async function liesPerson(zugang: Zugang): Promise<string> {
  const ergebnis = await lies(zugang, adressen(zugang.umgebung).person, personSchema);
  if (!ergebnis.ok) throw new DatevError(ergebnis.fehler.text);
  const { name, given_name, family_name } = ergebnis.daten.inhalt;
  return name || [given_name, family_name].filter(Boolean).join(" ") || "ohne Namen";
}

/** Zugriff bei DATEV beenden: erst der Refresh-Token, dann das Zugriffstoken. Scheitert es, ist er hier trotzdem weg */
export async function widerrufe(
  umgebung: DatevUmgebung,
  client: { clientId: string; clientSecret: string },
  tokens: { refresh: string; zugriff: string },
): Promise<boolean> {
  const basic = Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString("base64");
  const beende = async (token: string, art: string) => {
    const koerper = new URLSearchParams({ token, token_type_hint: art });
    const init = { method: "POST", headers: { authorization: `Basic ${basic}` }, body: koerper };
    return sende(umgebung, adressen(umgebung).widerruf, init, "nie").then(
      ({ status }) => status < 300,
      () => false,
    );
  };
  const dauerhaft = await beende(tokens.refresh, "refresh_token");
  await beende(tokens.zugriff, "access_token");
  return dauerhaft;
}

const NAMENSRAUM = Buffer.from("6f70656e62756368646174657662656c", "hex");

/** Feste GUID aus der Quelle und ihrer Datei (UUID Version 5, RFC 9562): Ein zweiter Versuch trifft dieselbe */
export function festeGuid(text: string): string {
  const h = createHash("sha1").update(NAMENSRAUM).update(text).digest().subarray(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  return h.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
