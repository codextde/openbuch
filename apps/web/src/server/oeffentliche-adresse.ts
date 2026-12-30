import { lookup } from "node:dns/promises";
import { parseIp, parseNetwork } from "@speicherstadt/auth-security/ip";
import { inGesperrtemNetz } from "./gesperrte-netze.ts";

/*
 * Adressen aus den Einstellungen, an die der Server selbst schreibt (KI-Auslesung, FinTS): Sie dürfen nicht auf lokale,
 * private oder Metadaten-Ziele zeigen, auch nicht über einen Hostnamen, der erst beim Abruf dorthin auflöst. Ein DNS-Wechsel
 * zwischen Prüfung und Abruf bleibt möglich.
 */

const GESPERRTE_NETZE = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "::/128",
  "::1/128",
  "64:ff9b:1::/48",
  "fc00::/7",
  "fe80::/10",
  "fec0::/10",
  "ff00::/8",
].map(parseNetwork);

const GESPERRTE_NAMEN = new Set(["metadata.google.internal", "metadata.goog", "instance-data", "localhost"]);

const ohneKlammern = (host: string) =>
  host
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .replace(/\.+$/, "");

export const hostOf = (url: URL): string => ohneKlammern(url.hostname);

/** Nur die Adresse selbst, ohne DNS: lokale Namen, Metadaten-Hosts und private IP-Literale */
export function blockedHost(host: string): boolean {
  const name = ohneKlammern(host);
  if (name === "localhost" || name.endsWith(".localhost") || GESPERRTE_NAMEN.has(name)) return true;
  return inGesperrtemNetz(name, GESPERRTE_NETZE);
}

/** Löst den Host auf: „intern“, wenn eine Adresse lokal oder privat ist, „unbekannt“, wenn der Name nicht auflöst */
export async function hostAufgeloest(host: string): Promise<"oeffentlich" | "intern" | "unbekannt"> {
  if (blockedHost(host)) return "intern";
  if (parseIp(host)) return "oeffentlich";
  const adressen = await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (adressen.length === 0) return "unbekannt";
  return adressen.some((a) => blockedHost(a.address)) ? "intern" : "oeffentlich";
}
