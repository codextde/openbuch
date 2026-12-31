import { networkErrorText } from "@haben/core";
import { XMLParser } from "fast-xml-parser";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { namensfolge, OrdnerError, type OrdnerDatei, type Quelle, uebersprungen } from "./quelle.ts";

/*
 * Ordner über WebDAV (RFC 4918), etwa Nextcloud oder ein NAS: auflisten, laden, verschieben. Aus der Antwort zählt nur der Name einer
 * Datei; die Adresse baut OpenBuch selbst, damit kein Server auf eine andere verweist.
 */

const FRIST_MS = 60_000;
/** Alle Anfragen eines Laufs zusammen; was offen bleibt, holt der nächste */
const GESAMT_MS = 10 * 60_000;
/** So lange nach der letzten Änderung wartet OpenBuch: Übers Netz kommt eine große Datei stückweise an */
const RUHE_MS = 60_000;
const MAX_LISTE = 16 * 1024 * 1024;
const PROPFIND =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>';

export type DavAbruf = (url: string, init: RequestInit) => Promise<Response>;

export interface DavZugang {
  /** Adresse des Ordners mit Schrägstrich am Ende */
  adresse: string;
  benutzer: string;
  passwort: string;
  ziel: string;
}

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, processEntities: false, jPath: false, maxNestedTags: 64 });
const ENTITAETEN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Nur die Entitäten, die XML selbst kennt; eigene Definitionen (DOCTYPE) lehnt `eintraege` ab */
const entschluesseln = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (ganz, dezimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITAETEN[name.toLowerCase()]!;
    const punkt = dezimal ? Number(dezimal) : Number.parseInt(hex!, 16);
    return punkt <= 0x10ffff ? String.fromCodePoint(punkt) : ganz;
  });

const alsListe = (wert: unknown): Record<string, unknown>[] =>
  (Array.isArray(wert) ? wert : wert === undefined || wert === "" ? [] : [wert]) as Record<string, unknown>[];
const alsText = (wert: unknown): string => (typeof wert === "string" ? entschluesseln(wert).trim() : "");

/** Länger ist kein Pfad; über einem beliebig langen liefe der Ausdruck unten Minuten */
const MAX_PFAD = 4096;

/** Letzter Teil des Pfads, entschlüsselt; null bei Ordnernamen, die keine Datei dieses Ordners sein können */
function nameAus(href: string): string | null {
  if (href.length > MAX_PFAD) return null;
  try {
    const name = decodeURIComponent(href.split(/[?#]/)[0]!.replace(/\/+$/, "").split("/").at(-1)!);
    return name === "" || name === "." || name === ".." || /[/\\\p{Cc}]/u.test(name) ? null : name;
  } catch {
    return null;
  }
}

/** `serverzeit` ist die Uhr des Servers, damit eine falsch gehende nichts ändert */
function eintraege(xml: string, serverzeit: number): OrdnerDatei[] {
  if (/<!DOCTYPE/i.test(xml)) throw new OrdnerError("Die Antwort des WebDAV-Servers ist nicht lesbar.");
  const antwort = parser.parse(xml) as { multistatus?: { response?: unknown } | string };
  if (antwort.multistatus === undefined) throw new OrdnerError("Unter dieser Adresse antwortet kein WebDAV-Ordner.");
  const antworten = typeof antwort.multistatus === "string" ? [] : alsListe(antwort.multistatus.response);
  return antworten.flatMap((eintrag) => {
    const name = nameAus(alsText(eintrag.href));
    const gut = alsListe(eintrag.propstat).find((p) => / 200( |$)/.test(alsText(p.status)));
    const prop = (gut?.prop ?? {}) as Record<string, unknown>;
    const ordner = typeof prop.resourcetype === "object" && prop.resourcetype !== null && "collection" in prop.resourcetype;
    if (!name || !gut || ordner || uebersprungen(name)) return [];
    const groesse = Number(alsText(prop.getcontentlength)) || 0;
    const kennzeichen = [groesse, alsText(prop.getetag) || alsText(prop.getlastmodified)].join("-").slice(0, 300);
    // Ohne lesbare Zeit gilt sie als frisch, bis sie unverändert bleibt (lauf.ts)
    const geaendert = Date.parse(alsText(prop.getlastmodified));
    return [{ name, groesse, kennzeichen, frisch: !(serverzeit - geaendert >= RUHE_MS) }];
  });
}

async function begrenzt(response: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const teile: Uint8Array<ArrayBuffer>[] = [];
  // let: zählt beim Lesen mit
  let groesse = 0;
  for await (const teil of response.body ?? []) {
    groesse += teil.length;
    if (groesse > max) throw new OrdnerError("ist größer als 20 MB");
    teile.push(teil);
  }
  return new Uint8Array(await new Blob(teile).arrayBuffer());
}

const STATUS: Record<number, string> = {
  401: "Der WebDAV-Server lehnt Benutzername oder Passwort ab. Bei Nextcloud brauchst du mit Zwei-Faktor-Anmeldung ein App-Passwort.",
  403: "Der WebDAV-Server erlaubt diesem Benutzer den Zugriff nicht.",
  404: "Den Ordner gibt es auf dem WebDAV-Server nicht.",
  405: "Unter dieser Adresse antwortet kein WebDAV-Ordner.",
  423: "Die Datei ist auf dem WebDAV-Server gesperrt.",
  507: "Auf dem WebDAV-Server ist kein Platz mehr.",
};

export function webdavQuelle({ adresse, benutzer, passwort, ziel }: DavZugang, holen: DavAbruf): Quelle {
  const authorization = `Basic ${Buffer.from(`${benutzer}:${passwort}`).toString("base64")}`;
  const ende = Date.now() + GESAMT_MS;
  const zu = (...teile: string[]) => adresse + teile.map(encodeURIComponent).join("/");

  async function anfrage(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: string } = {},
    erlaubt: readonly number[] = [],
  ): Promise<Response> {
    if (Date.now() >= ende) throw new OrdnerError("Der WebDAV-Server antwortet zu langsam. OpenBuch macht beim nächsten Mal weiter.");
    const headers = { authorization, "user-agent": "OpenBuch", ...init.headers };
    const response = await holen(url, { ...init, method, headers, redirect: "manual", signal: AbortSignal.timeout(FRIST_MS) }).catch((error: unknown) => {
      if (error instanceof OrdnerError) throw error;
      throw new OrdnerError(`Der WebDAV-Server ist nicht erreichbar: ${networkErrorText(error)}`, { cause: error });
    });
    if (response.ok || erlaubt.includes(response.status)) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status >= 300 && response.status < 400)
      throw new OrdnerError("Der WebDAV-Server leitet auf eine andere Adresse weiter. Trag die Zieladresse ein.");
    throw new OrdnerError(STATUS[response.status] ?? `Der WebDAV-Server antwortet mit HTTP ${response.status}.`);
  }

  return {
    async liste() {
      const response = await anfrage("PROPFIND", adresse, { headers: { depth: "1", "content-type": "application/xml; charset=utf-8" }, body: PROPFIND });
      if (response.status !== 207) throw new OrdnerError("Unter dieser Adresse antwortet kein WebDAV-Ordner.");
      const serverzeit = Date.parse(response.headers.get("date") ?? "") || Date.now();
      const dateien = eintraege(new TextDecoder().decode(await begrenzt(response, MAX_LISTE)), serverzeit);
      return dateien.sort((a, b) => a.name.localeCompare(b.name, "de"));
    },
    async lesen(name) {
      return begrenzt(await anfrage("GET", zu(name)), MAX_DOCUMENT_SIZE);
    },
    async ablegen(name) {
      // 405: Den Unterordner gibt es schon
      await (await anfrage("MKCOL", zu(ziel), {}, [405])).body?.cancel();
      // let: zählt, bis ein Name frei ist; 412 heißt, es gibt ihn schon
      for (let nr = 1; nr <= 100; nr++) {
        const response = await anfrage("MOVE", zu(name), { headers: { destination: zu(ziel, namensfolge(name, nr)), overwrite: "F" } }, [412]);
        await response.body?.cancel();
        if (response.status !== 412) return;
      }
      throw new OrdnerError(`In „${ziel}“ gibt es schon zu viele Dateien mit dem Namen „${name}“.`);
    },
  };
}
