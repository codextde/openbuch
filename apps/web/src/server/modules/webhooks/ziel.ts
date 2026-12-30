import { lookup } from "node:dns/promises";
import { inNetwork, parseIp, parseNetwork } from "@speicherstadt/auth-security/ip";

/*
 * Ziele der Webhooks (#3186): Link-Local (darunter die Metadaten der Cloud unter 169.254.169.254) und unbestimmte Adressen
 * (0.0.0.0 erreicht oft den eigenen Rechner) sind gesperrt, auch als IPv4-mapped IPv6 und hinter einem Namen. Das eigene
 * Netz und Loopback sind für Webhooks aus den Einstellungen erlaubt: n8n läuft oft im selben Docker-Netz oder auf demselben
 * Rechner. Ein Webhook, den ein Programm über die API anlegt, darf dorthin nur mit dem Recht webhooks:intern; sonst könnte ein
 * Token über OpenBuch das Netz dahinter abtasten.
 */

const GESPERRT = ["0.0.0.0/8", "169.254.0.0/16", "::/128", "fe80::/10"].map(parseNetwork);
/** Nicht öffentlich nach den Registern der IANA: privat, Loopback, geteilt (CGNAT), reserviert, Multicast und Präfixe, die eine IPv4 einbetten */
const EIGENES_NETZ = [
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/3",
  "::/96",
  "64:ff9b::/96",
  "64:ff9b:1::/48",
  "100::/64",
  "2002::/16",
  "fc00::/7",
  "fec0::/10",
  "ff00::/8",
].map(parseNetwork);

/** Auch, was sich nicht als Adresse lesen lässt: Was OpenBuch nicht prüfen kann, wählt es nicht an */
export const gesperrt = (adresse: string) => {
  const ip = parseIp(adresse);
  return ip === null || GESPERRT.some((netz) => inNetwork(ip, netz));
};

export const imEigenenNetz = (adresse: string) => {
  const ip = parseIp(adresse);
  return ip !== null && EIGENES_NETZ.some((netz) => inNetwork(ip, netz));
};

/** Hostname der URL ohne Klammern einer IPv6-Adresse */
export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

/**
 * Löst den Host auf und prüft jede Adresse; gesendet wird nur an die zurückgegebenen, damit ein Name zwischen Prüfung und
 * Senden nicht auf eine andere zeigen kann (DNS-Rebinding). Wirft, wenn der Name nicht auflöst.
 */
export async function zielAufloesen(host: string, eigenesNetz: boolean): Promise<{ adressen: string[] } | { gesperrt: string; grund: string }> {
  const adressen = parseIp(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  const verboten = adressen.find(gesperrt);
  if (verboten) return { gesperrt: verboten, grund: "ist Link-Local oder unbestimmt" };
  const intern = eigenesNetz ? undefined : adressen.find(imEigenenNetz);
  return intern ? { gesperrt: intern, grund: "liegt im eigenen Netz; dafür fehlt dem Token das Recht webhooks:intern" } : { adressen };
}
