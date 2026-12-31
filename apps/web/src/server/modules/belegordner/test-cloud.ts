import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

/*
 * OneDrive, Google Drive und Dropbox zum Testen nachgebaut, mit Anmeldung: ein Speicher mit Ordnern und Dateien, den alle drei
 * Schnittstellen in der Form ihrer Dokumentation zeigen (docs/belegordner.md nennt die Seiten). Nichts davon verlässt den Rechner.
 */

const CLIENT = { id: "client-1", secret: "schluessel-1" };
export const TESTCLIENT = { clientId: CLIENT.id, clientSecret: CLIENT.secret };
const ORDNER = "application/vnd.google-apps.folder";
const WURZEL = "wurzel";

export interface Knoten {
  id: string;
  name: string;
  eltern: string;
  /** null: Ordner */
  inhalt: Uint8Array | null;
  geaendert: Date;
  /** Nur Google: eigene Art statt der einer Datei */
  mime?: string;
  /** Nur Google: im Papierkorb */
  geloescht?: boolean;
}

export interface Testcloud {
  url: string;
  knoten: Map<string, Knoten>;
  konto: { adresse: string; kennung: string };
  jeSeite: number;
  /** Methode und Pfad jeder Anfrage an die Schnittstelle */
  anfragen: string[];
  erneuerungen: number;
  widerrufen: string[];
  /** `widerruf`: Mit diesem Status lehnt der Anbieter es ab, den Zugriff zu beenden */
  stoerung: { widerruf?: number; rechte?: string; error?: string; beschreibung?: string; entzogen?: boolean; bremse?: number; pause?: string; ort?: string };
  /** Eigene Antwort statt der nachgebauten */
  antwort: ((weg: string) => [number, object] | null) | null;
  lege(name: string, inhalt: Uint8Array | null, wo?: { eltern?: string; geaendert?: Date; mime?: string }): string;
  /** Pfade aller Dateien */
  pfade(): string[];
  /** Das Zugriffstoken gilt nicht mehr, der Refresh-Token schon */
  abgelaufen(): void;
  schliessen(): Promise<void>;
}

type Antwort = [status: number, inhalt: object | Uint8Array | null, kopf?: Record<string, string>];
type Anfrage = { method: string; pfad: string; params: URLSearchParams; kopf: IncomingMessage["headers"]; body: string };

const idToken = (claims: object) => ["{}", JSON.stringify(claims), ""].map((teil) => Buffer.from(teil).toString("base64url")).join(".");
const sha = (inhalt: Uint8Array) => createHash("sha256").update(inhalt).digest("hex");

/** Anmeldeseite, Tausch, Erneuern und Widerruf wie bei den Anbietern, mit Prüfung von Client, Weiterleitung und PKCE */
function anmeldung(cloud: Testcloud) {
  const codes = new Map<string, URLSearchParams>();
  const token = { refresh: "", access: "" };
  const neu = () => randomBytes(8).toString("hex");

  function anmelden(params: URLSearchParams): Antwort {
    const { error, beschreibung = "" } = cloud.stoerung;
    const ziel = new URL(params.get("redirect_uri")!);
    ziel.searchParams.set("state", params.get("state")!);
    const code = neu();
    codes.set(code, params);
    for (const [name, wert] of error
      ? [
          ["error", error],
          ["error_description", beschreibung],
        ]
      : [["code", code]])
      ziel.searchParams.set(name!, wert!);
    return [302, null, { location: ziel.href }];
  }

  function tauschen(params: URLSearchParams, pfad: string): Antwort {
    if (params.get("client_id") !== CLIENT.id || params.get("client_secret") !== CLIENT.secret) return [401, { error: "invalid_client" }];
    const microsoft = pfad.includes("/oauth2/v2.0/");
    if (params.get("grant_type") === "refresh_token") {
      if (cloud.stoerung.entzogen || params.get("refresh_token") !== token.refresh) return [400, { error: "invalid_grant" }];
      cloud.erneuerungen++;
      token.access = neu();
      return [200, { access_token: token.access, expires_in: 3599, ...(microsoft ? { refresh_token: token.refresh } : {}) }];
    }
    const offen = codes.get(params.get("code") ?? "");
    codes.delete(params.get("code") ?? "");
    const pruefung = offen?.get("code_challenge") ?? null;
    const passt =
      pruefung === null ||
      pruefung ===
        createHash("sha256")
          .update(params.get("code_verifier") ?? "")
          .digest("base64url");
    if (!offen || !passt || offen.get("redirect_uri") !== params.get("redirect_uri")) return [400, { error: "invalid_grant" }];
    Object.assign(token, { refresh: neu(), access: neu() });
    // Dropbox gibt den Refresh-Token nur mit token_access_type=offline, Google nur mit access_type=offline
    const dauerhaft = microsoft || [offen.get("token_access_type"), offen.get("access_type")].includes("offline");
    const { adresse, kennung } = cloud.konto;
    const claims = microsoft ? { preferred_username: adresse, tid: "verzeichnis-1", oid: kennung } : { email: adresse, sub: kennung };
    const antwort = { access_token: token.access, expires_in: 3599, scope: cloud.stoerung.rechte ?? offen.get("scope"), id_token: idToken(claims) };
    return [200, { ...antwort, ...(dauerhaft ? { refresh_token: token.refresh } : {}) }];
  }

  return { token, anmelden, tauschen };
}

/** Kinder eines Ordners, seitenweise; der Zeiger ist die Stelle, an der es weitergeht */
function seite(cloud: Testcloud, eltern: string, ab: number, passt: (k: Knoten) => boolean = () => true) {
  const alle = [...cloud.knoten.values()].filter((k) => k.eltern === eltern && passt(k));
  return { teil: alle.slice(ab, ab + cloud.jeSeite), weiter: ab + cloud.jeSeite < alle.length ? ab + cloud.jeSeite : null };
}

/** Microsoft Graph: learn.microsoft.com/graph/api/resources/driveitem */
function graph(cloud: Testcloud, { method, pfad, params, body, kopf }: Anfrage): Antwort {
  const weg = pfad.replace("/v1.0/me/drive/", "");
  const nichtDa: Antwort = [404, { error: { code: "itemNotFound", message: "Item not found" } }];
  const vergeben: Antwort = [409, { error: { code: "nameAlreadyExists", message: "Name already exists" } }];
  const zeigen = (k: Knoten) => ({
    ...{ id: k.id, name: k.name, size: k.inhalt?.length ?? 0, lastModifiedDateTime: k.geaendert.toISOString() },
    ...(k.inhalt ? { file: { mimeType: "application/pdf" } } : { folder: { childCount: 0 } }),
    cTag: k.inhalt ? `"c:{${k.id}},${sha(k.inhalt).slice(0, 8)}"` : "",
  });
  const [, id = WURZEL, rest = ""] = /^(?:root|items\/([^/:]+))(.*)$/.exec(weg) ?? [];
  if (id !== WURZEL && !cloud.knoten.has(id)) return nichtDa;
  const kind = (eltern: string, name: string) => [...cloud.knoten.values()].find((k) => k.eltern === eltern && k.name.toLowerCase() === name.toLowerCase());
  if (rest.startsWith(":/")) {
    const da = kind(id, decodeURIComponent(rest.slice(2)));
    return da ? [200, zeigen(da)] : nichtDa;
  }
  if (rest === "/children" && method === "POST") {
    const { name } = JSON.parse(body) as { name: string };
    if (kind(id, name)) return vergeben;
    return [201, zeigen(cloud.knoten.get(cloud.lege(name, null, { eltern: id }))!)];
  }
  if (rest === "/children") {
    const { teil, weiter } = seite(cloud, id, Number(params.get("$skiptoken") ?? 0));
    const naechste = weiter === null ? {} : { "@odata.nextLink": `${cloud.stoerung.ort ?? cloud.url}/v1.0/me/drive/${weg}?$skiptoken=${weiter}` };
    return [200, { value: teil.map(zeigen), ...naechste }];
  }
  // Der Inhalt liegt unter einer eigenen, schon berechtigten Adresse
  if (rest === "/content") return [302, null, { location: `${cloud.stoerung.ort ?? cloud.url}/speicher/${id}` }];
  const knoten = cloud.knoten.get(id)!;
  if (kopf["if-match"] !== undefined && kopf["if-match"] !== zeigen(knoten).cTag)
    return [412, { error: { code: "preconditionFailed", message: "ETag does not match current item's value" } }];
  const neu = JSON.parse(body) as { name: string; parentReference: { id: string } };
  if (kind(neu.parentReference.id, neu.name)) return vergeben;
  Object.assign(knoten, { name: neu.name, eltern: neu.parentReference.id });
  return [200, zeigen(knoten)];
}

/** Drive API v3: developers.google.com/workspace/drive/api/reference/rest/v3/files */
function drive(cloud: Testcloud, { method, pfad, params, body }: Anfrage): Antwort {
  const id = decodeURIComponent(pfad.replace(/^\/drive\/v3\/files\/?/, ""));
  if (pfad === "/drive/v3/drives") return [200, { drives: [{ id: "ablage-1", name: "Ablage der Firma" }] }];
  const zeigen = (k: Knoten) => ({
    ...{ id: k.id, name: k.name, mimeType: k.mime ?? (k.inhalt ? "application/pdf" : ORDNER), modifiedTime: k.geaendert.toISOString() },
    ...(k.inhalt && !k.mime ? { size: String(k.inhalt.length), md5Checksum: createHash("md5").update(k.inhalt).digest("hex") } : {}),
  });
  if (id === "" && method === "POST") {
    const neu = JSON.parse(body) as { name: string; parents: string[] };
    return [200, { id: cloud.lege(neu.name, null, { eltern: neu.parents[0]! }) }];
  }
  if (id === "") {
    const q = params.get("q")!;
    const [, eltern] = /^'([^']+)' in parents/.exec(q)!;
    const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
    const passt = (k: Knoten) => (name === undefined || k.name === name) && (!q.includes("mimeType =") || k.inhalt === null);
    const { teil, weiter } = seite(cloud, eltern === "root" ? WURZEL : eltern!, Number(params.get("pageToken") ?? 0), passt);
    return [200, { files: teil.map(zeigen), ...(weiter === null ? {} : { nextPageToken: String(weiter) }) }];
  }
  const knoten = cloud.knoten.get(id);
  if (!knoten) return [404, { error: { code: 404, message: `File not found: ${id}.`, errors: [{ reason: "notFound" }] } }];
  if (params.get("alt") === "media") return [200, knoten.inhalt];
  if (method === "PATCH" && knoten.eltern === params.get("removeParents")) knoten.eltern = params.get("addParents")!;
  return [200, { ...zeigen(knoten), trashed: knoten.geloescht ?? false }];
}

/** Dropbox API v2: dropbox.com/developers/documentation/http/documentation */
function dropbox(cloud: Testcloud, { pfad, kopf, body }: Anfrage): Antwort {
  const weg = pfad.replace("/2/", "");
  const daten = (body === "" ? {} : JSON.parse(body)) as Record<string, string>;
  const pfadVon = (k: Knoten): string => `${k.eltern === WURZEL ? "" : pfadVon(cloud.knoten.get(k.eltern)!)}/${k.name}`;
  const unter = (p: string) => [...cloud.knoten.values()].find((k) => pfadVon(k).toLowerCase() === p.toLowerCase());
  const nichtDa = (feld: string): Antwort => [409, { error_summary: `${feld}/not_found/..`, error: { ".tag": feld } }];
  const zeigen = (k: Knoten) => ({
    ...{ ".tag": k.inhalt ? "file" : "folder", id: `id:${k.id}`, name: k.name, path_lower: pfadVon(k).toLowerCase(), path_display: pfadVon(k) },
    ...(k.inhalt ? { size: k.inhalt.length, content_hash: sha(k.inhalt), server_modified: k.geaendert.toISOString(), is_downloadable: true } : {}),
  });
  const elternVon = (p: string) => unter(p.slice(0, p.lastIndexOf("/")))?.id ?? WURZEL;
  if (weg === "users/get_current_account") return [200, { account_id: cloud.konto.kennung, email: cloud.konto.adresse }];
  if (weg === "auth/token/revoke") {
    if (cloud.stoerung.widerruf) return [cloud.stoerung.widerruf, {}];
    cloud.widerrufen.push("dropbox");
    return [200, null];
  }
  if (weg === "files/list_folder" || weg === "files/list_folder/continue") {
    const [id, ab] = daten.cursor ? daten.cursor.split("|") : [daten.path === "" ? WURZEL : unter(daten.path!)?.id, "0"];
    if (!id) return nichtDa("path");
    const { teil, weiter } = seite(cloud, id, Number(ab));
    return [200, { entries: teil.map(zeigen), cursor: `${id}|${weiter ?? 0}`, has_more: weiter !== null }];
  }
  if (weg === "files/create_folder_v2") {
    if (unter(daten.path!)) return [409, { error_summary: "path/conflict/folder/..", error: { ".tag": "path" } }];
    cloud.lege(daten.path!.split("/").at(-1)!, null, { eltern: elternVon(daten.path!) });
    return [200, {}];
  }
  if (weg === "files/get_metadata") {
    const da = unter(daten.path!);
    return da ? [200, zeigen(da)] : nichtDa("path");
  }
  if (weg === "files/download") {
    const da = unter((JSON.parse(String(kopf["dropbox-api-arg"])) as { path: string }).path);
    return da?.inhalt ? [200, da.inhalt] : nichtDa("path");
  }
  const da = unter(daten.from_path!);
  if (!da) return nichtDa("from_lookup");
  const name = daten.to_path!.split("/").at(-1)!;
  const eltern = elternVon(daten.to_path!);
  Object.assign(da, { eltern, name: unter(daten.to_path!) ? name.replace(/(\.[^.]+)$/, " (1)$1") : name });
  return [200, { metadata: zeigen(da) }];
}

export async function starteCloudServer({ port = 0 } = {}): Promise<Testcloud> {
  const cloud: Omit<Testcloud, "url" | "schliessen" | "lege" | "pfade" | "abgelaufen"> = {
    ...{ knoten: new Map(), konto: { adresse: "max@firma.example", kennung: "konto-1" }, jeSeite: 100, anfragen: [], erneuerungen: 0 },
    ...{ widerrufen: [], stoerung: {}, antwort: null },
  };
  const ganz = cloud as Testcloud;
  const { token, anmelden, tauschen } = anmeldung(ganz);

  /** Was vor der Schnittstelle kommt: Bremse, eigene Antworten und das Token */
  function vorweg({ method, pfad, kopf }: Anfrage): Antwort | null {
    cloud.anfragen.push(`${method} ${pfad}`);
    if (cloud.stoerung.bremse) {
      cloud.stoerung.bremse--;
      return [429, { error: { code: "TooManyRequests" } }, { "retry-after": cloud.stoerung.pause ?? "0" }];
    }
    const eigene = cloud.antwort?.(`${method} ${pfad}`);
    if (eigene) return eigene;
    const angemeldet = kopf.authorization === `Bearer ${token.access}` && !cloud.stoerung.entzogen;
    return angemeldet ? null : [401, { error_summary: "expired_access_token/..", error: { code: "InvalidAuthenticationToken" } }];
  }

  function antworten(anfrage: Anfrage): Antwort {
    const { pfad, params, body, kopf } = anfrage;
    if (/\/(auth|authorize)$/.test(pfad)) return anmelden(params);
    if (/\/token$/.test(pfad)) return tauschen(new URLSearchParams(body), pfad);
    if (pfad === "/revoke") {
      if (cloud.stoerung.widerruf) return [cloud.stoerung.widerruf, {}];
      cloud.widerrufen.push(new URLSearchParams(body).get("token")!);
      return [200, {}];
    }
    if (pfad.startsWith("/speicher/"))
      return kopf.authorization ? [400, { error: "Hierher gehört kein Token" }] : [200, cloud.knoten.get(pfad.split("/").at(-1)!)!.inhalt];
    const zuerst = vorweg(anfrage);
    if (zuerst) return zuerst;
    return pfad.startsWith("/v1.0/") ? graph(ganz, anfrage) : pfad.startsWith("/drive/") ? drive(ganz, anfrage) : dropbox(ganz, anfrage);
  }

  const server = createServer(async (request, response) => {
    const teile: Buffer[] = [];
    for await (const teil of request) teile.push(teil as Buffer);
    const { pathname, searchParams } = new URL(request.url!, "http://localhost");
    const anfrage = { method: request.method!, pfad: pathname, params: searchParams, kopf: request.headers, body: Buffer.concat(teile).toString("utf8") };
    const [status, inhalt, kopf] = antworten(anfrage);
    const roh = inhalt instanceof Uint8Array;
    response.writeHead(status, { "content-type": roh ? "application/octet-stream" : "application/json", ...kopf });
    response.end(inhalt === null ? undefined : roh ? inhalt : JSON.stringify(inhalt));
  });
  await new Promise<void>((fertig) => server.listen(port, "127.0.0.1", fertig));
  // let: zählt die Kennungen
  let nr = 0;
  const pfadVon = (k: Knoten): string => `${cloud.knoten.has(k.eltern) ? `${pfadVon(cloud.knoten.get(k.eltern)!)}/` : ""}${k.name}`;
  return Object.assign(ganz, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    lege(
      name: string,
      inhalt: Uint8Array | null,
      { eltern = WURZEL, geaendert = new Date(Date.now() - 3_600_000), mime }: Parameters<Testcloud["lege"]>[2] = {},
    ) {
      const id = `K-${++nr}`;
      cloud.knoten.set(id, { id, name, inhalt, eltern, geaendert, ...(mime ? { mime } : {}) });
      return id;
    },
    pfade: () =>
      [...cloud.knoten.values()]
        .filter((k) => k.inhalt)
        .map(pfadVon)
        .sort(),
    abgelaufen: () => void Object.assign(token, { access: "" }),
    schliessen: () => new Promise<void>((fertig) => server.close(() => fertig())),
  });
}
