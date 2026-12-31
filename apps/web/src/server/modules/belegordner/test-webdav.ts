import { createHash } from "node:crypto";

/* Nachgebauter WebDAV-Server für Tests: ein Ordner mit Dateien und Unterordnern im Speicher */

export interface TestDav {
  /** Pfad unter der Wurzel → Inhalt; Ordner enden mit „/“ */
  dateien: Map<string, Uint8Array | null>;
  benutzer: string;
  passwort: string;
  /** Letzte Änderung aller Dateien; ohne Angabe vor einer Stunde, null: Der Server nennt keine */
  geaendert?: Date | null;
  /** Eigene Antwort statt der nachgebauten */
  antwort?: (method: string, pfad: string) => Response | null;
}

const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

function propfind(dav: TestDav, pfad: string): Response {
  if (!dav.dateien.has(pfad)) return new Response(null, { status: 404 });
  const direkt = [...dav.dateien].filter(([p]) => p !== pfad && p.startsWith(pfad) && !p.slice(pfad.length).replace(/\/$/, "").includes("/"));
  const antworten = [[pfad, dav.dateien.get(pfad) ?? null] as const, ...direkt].map(([p, inhalt]) => {
    const href = p.split("/").map(encodeURIComponent).join("/");
    const art = p.endsWith("/")
      ? "<d:resourcetype><d:collection/></d:resourcetype>"
      : `<d:resourcetype/><d:getcontentlength>${inhalt!.length}</d:getcontentlength>`;
    const geaendert = dav.geaendert === undefined ? new Date(Date.now() - 3_600_000) : dav.geaendert;
    const zeit = geaendert ? `<d:getlastmodified>${geaendert.toUTCString()}</d:getlastmodified>` : "";
    const etag = `<d:getetag>&quot;${inhalt ? createHash("sha256").update(inhalt).digest("hex").slice(0, 16) : p.length}&quot;</d:getetag>`;
    return `<d:response><d:href>${xml(href)}</d:href><d:propstat><d:prop>${art}${zeit}${etag}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  });
  return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${antworten.join("")}</d:multistatus>`, { status: 207 });
}

function verschieben(dav: TestDav, pfad: string, kopf: Headers): Response {
  const ziel = decodeURIComponent(new URL(kopf.get("destination")!).pathname);
  const inhalt = dav.dateien.get(pfad);
  if (inhalt === undefined) return new Response(null, { status: 404 });
  if (dav.dateien.has(ziel)) return new Response(null, { status: kopf.get("overwrite") === "F" ? 412 : 204 });
  dav.dateien.delete(pfad);
  dav.dateien.set(ziel, inhalt);
  return new Response(null, { status: 201 });
}

export function testDav(dav: TestDav): (url: string, init: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const kopf = new Headers(init.headers);
    const pfad = decodeURIComponent(new URL(url).pathname);
    const method = init.method ?? "GET";
    const eigene = dav.antwort?.(method, pfad);
    if (eigene) return eigene;
    if (kopf.get("authorization") !== `Basic ${Buffer.from(`${dav.benutzer}:${dav.passwort}`).toString("base64")}`) return new Response(null, { status: 401 });
    if (method === "PROPFIND") return propfind(dav, pfad);
    if (method === "MOVE") return verschieben(dav, pfad, kopf);
    if (method === "MKCOL") {
      if (dav.dateien.has(`${pfad}/`)) return new Response(null, { status: 405 });
      dav.dateien.set(`${pfad}/`, null);
      return new Response(null, { status: 201 });
    }
    const inhalt = dav.dateien.get(pfad);
    return inhalt ? new Response(new Uint8Array(inhalt)) : new Response(null, { status: 404 });
  };
}
