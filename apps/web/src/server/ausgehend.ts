import { lookup } from "node:dns/promises";
import { inNetwork, parseIp, parseNetwork } from "@speicherstadt/auth-security/ip";
import { UserError } from "./errors.ts";

/*
 * Anfragen an Adressen, die ein Inhaber selbst einträgt (Webshop, WebDAV). Wie bei den Webhooks (modules/webhooks/ziel.ts) bleiben das
 * eigene Netz und Loopback erlaubt, weil Shop oder Nextcloud oft daneben laufen; Link-Local (darunter die Metadaten der Cloud) und
 * unbestimmte Adressen sind gesperrt. Gesendet wird nur an die geprüfte Adresse, damit ein Name danach nicht auf eine andere zeigt.
 */

const GESPERRT = ["0.0.0.0/8", "169.254.0.0/16", "::/128", "fe80::/10"].map(parseNetwork);

const EIGENES_NETZ = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7"].map(parseNetwork);

export class ZielGesperrtError extends UserError {}

const verboten = (adresse: string): boolean => {
  const ip = parseIp(adresse);
  return ip !== null && GESPERRT.some((netz) => inNetwork(ip, netz));
};

async function adressenVon(host: string): Promise<string[]> {
  const adressen = parseIp(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  if (adressen.some(verboten)) throw new ZielGesperrtError(`Die Adresse ${host} führt in ein gesperrtes Netz.`);
  return adressen;
}

/** Ob ein Name nur ins eigene Netz führt; dort ist eine Verbindung ohne Verschlüsselung vertretbar */
export async function imEigenenNetz(host: string): Promise<boolean> {
  const adressen = await adressenVon(host).catch(() => []);
  return adressen.length > 0 && adressen.every((adresse) => EIGENES_NETZ.some((netz) => inNetwork(parseIp(adresse)!, netz)));
}

/** Wie `fetch`, nur an geprüfte Adressen und ohne Weiterleitungen zu folgen */
export async function ausgehend(url: string | URL, init: RequestInit = {}): Promise<Response> {
  const ziel = new URL(url);
  const host = ziel.hostname.replace(/^\[|\]$/g, "");
  const adressen = await adressenVon(host);
  // let: der Reihe nach wie die Auflösung, etwa ::1 vor 127.0.0.1; die nächste nur, wenn keine Verbindung zustande kam
  let fehler: unknown = new Error("Der Name löst auf keine Adresse auf");
  for (const adresse of adressen) {
    const an = new URL(ziel);
    an.hostname = adresse.includes(":") ? `[${adresse}]` : adresse;
    const headers = new Headers(init.headers);
    headers.set("host", ziel.host);
    try {
      // Option von Bun: das Zertifikat gilt für den Namen, nicht für die Adresse
      return await fetch(an, { ...init, headers, redirect: "manual", ...(host === adresse ? {} : { tls: { serverName: host } }) } as RequestInit);
    } catch (error) {
      fehler = error;
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) break;
    }
  }
  throw fehler;
}
