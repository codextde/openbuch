import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/*
 * Was ein Modul im Speicher behält, gilt für jede Firma des Servers. Hängt es an deren Daten, gehört es in `jeFirma` (kontext.ts),
 * sonst sähe eine Firma, was eine andere gemerkt hat. Eine neue Zeile hier braucht deshalb einen Grund, warum das nicht zutrifft.
 */
const OHNE_FIRMA: Readonly<Record<string, string>> = {
  "auth.ts:instance": "Konfiguration der Anmeldung; die Daten liest sie je Anfrage aus der Zentrale",
  "betreiber-verzeichnis.ts:state": "Dateien des Betreibers",
  "client-ip.ts:ermitteln": "Konfiguration des Proxys",
  "db/actor.ts:store": "Rahmen je Anfrage",
  "db/index.ts:client": "Pool der ersten Firma, die übrigen hält jeDatenbank",
  "db/index.ts:registry": "Alle Pools, zum Schließen",
  "db/index.ts:weitere": "Schlüssel ist die Nummer der Firma",
  "env.ts:cached": "Umgebung des Servers, je Firma abgewandelt in umgebung.ts",
  "firmen/erreichbar.ts:gestoert": "Schlüssel ist die Nummer der Firma",
  "firmen/kontext.ts:prozessweit": "Die Firmen selbst",
  "firmen/umzug.ts:prozessweit": "Der Umzug der Zugänge hält alle an",
  "firmen/verzeichnis.ts:prozessweit": "Die Firmen selbst",
  "hilfe.ts:ausliefern": "Seiten der Hilfe, in jeder Installation dieselben",
  "log-kontext.ts:state": "Rahmen je Anfrage",
  "log.ts:state": "Konfiguration der Ausgabe",
  "oidc.ts:discoveryCheck": "SSO gibt es nur mit einer Firma",
  "pdf-leser.ts:prozessweit": "Dienst ohne Gedächtnis",
  "rechte/sicht.ts:store": "Rahmen je Anfrage",
  "setup-code.ts:store": "Einrichtung der Installation",
  "sso-mode.ts:appLock": "Sperre der laufenden App",
  "sso-mode.ts:startupCheck": "Betriebsart des Servers",
  "storage.ts:built": "Verschlüsselung; das Verzeichnis kommt bei jedem Zugriff aus env()",
  "teil-upload.ts:inArbeit": "Zufällige Kennungen, nur als Sperre",
  "teil-upload.ts:zurueckgestellt": "Hängt am Formular der Anfrage",
  "modules/amazon/connections.ts:clientFactory": "Austauschbar im Test",
  "modules/api/documents.ts:backgroundWork": "Läufe, auf die der Test wartet",
  "modules/archiv/fastbill-zugang.ts:clientFactory": "Austauschbar im Test",
  "modules/archiv/lexoffice.ts:clientFactory": "Austauschbar im Test",
  "modules/archiv/moco.ts:clientFactory": "Austauschbar im Test",
  "modules/archiv/sevdesk-zugang.ts:clientFactory": "Austauschbar im Test",
  "modules/archiv/umzug-lauf.ts:controllers": "Die Map je Quelle ist jeFirma",
  "modules/archiv/umzug-lauf.ts:uploads": "Das Set je Quelle ist jeFirma",
  "modules/archiv/vollexport.ts:vorlaeufige": "Dateien eines Befehls",
  "modules/bank/abruf-sperre.ts:store": "Der Inhalt ist jeFirma",
  "modules/bank/eb-zugang.ts:clientFactory": "Austauschbar im Test",
  "modules/bank/faellige-zahlungen.ts:einzugJeDatei": "Schlüssel ist der SHA-256 des Inhalts",
  "modules/bank/fints-vorgang.ts:store": "Der Inhalt ist jeFirma",
  "modules/bank/vivid-abruf.ts:clientFactory": "Austauschbar im Test",
  "modules/amazon-einkauf/zugang.ts:abruf": "Austauschbar im Test",
  "modules/bank/openbuch/wartet-auf-beleg.ts:vorwissen": "Schlüssel ist die Transaktion",
  "modules/belegordner/verwaltung.ts:abruf": "Austauschbar im Test",
  "modules/belege/extraction-anthropic.ts:clients": "Schlüssel ist der API-Schlüssel der Firma",
  "modules/belege/openbuch/e-rechnung.ts:gemerkt": "Schlüssel ist der SHA-256 des Inhalts",
  "modules/belege/pdf-dienst.ts:prozessweit": "Schlüssel ist der SHA-256 des Inhalts",
  "modules/betrieb/metriken.ts:probe": "Zustand des Servers",
  "modules/elster/auftrag.ts:store": "Der Inhalt ist jeFirma",
  "modules/elster/elster.ts:client": "ERiC, einmal je Server",
  "modules/elster/elster.ts:installState": "ERiC, einmal je Server",
  "modules/etsy/connections.ts:clientFactory": "Austauschbar im Test",
  "modules/firmen/anlegen.ts:prozessweit": "Anlegen weiterer Firmen",
  "modules/konto/passwort-vergessen.ts:anfragen": "Bremse der Anmeldung, läuft in der Zentrale",
  "modules/mail/ablage.ts:sentFolderFactory": "Austauschbar im Test",
  "modules/mail/graph/token.ts:current": "Gilt nur mit denselben Zugangsdaten",
  "modules/mail/graph/token.ts:overrides": "Austauschbar im Test",
  "modules/mail/transport.ts:transportFactory": "Austauschbar im Test",
  "modules/mcp/server.ts:cachedEndpoint": "Gilt nur mit derselben Adresse",
  "modules/rechnungen/vorschau-datei.ts:prozessweit": "Der Inhalt ist jeFirma",
  "modules/stammdaten/layout-pakete.ts:renderers": "Schlüssel ist der Hash der Pakete",
  "modules/stammdaten/schriften.ts:fontCache": "Schlüssel ist der Hash der Schriften",
  "modules/stores/connections.ts:appStoreFactory": "Austauschbar im Test",
  "modules/stores/connections.ts:googlePlayFactory": "Austauschbar im Test",
  "modules/textebene/openbuch/texterkennung.ts:prozessweit": "Der Inhalt ist jeFirma",
  "modules/umstellung/cli.ts:code": "Exit-Code eines Befehls",
  "modules/webhooks/ereignisse.ts:zuletzt": "Bremse des Aufräumens",
  "modules/webhooks/zustellen.ts:anstossAn": "Austauschbar im Test",
  "modules/zahlungsdienstleister/ebay-loeschung.ts:schluesselClients": "Öffentliche Schlüssel von eBay je Zugang",
  "modules/zahlungsdienstleister/ebay.ts:clientFactory": "Austauschbar im Test",
  "modules/zahlungsdienstleister/paypal.ts:clientFactory": "Austauschbar im Test",
  "modules/zahlungsdienstleister/shop-zugang.ts:abruf": "Austauschbar im Test",
  "modules/zahlungsdienstleister/stripe.ts:clientFactory": "Austauschbar im Test",
};

/** Auf Modulebene: `let`, leere Behälter, `globalThis` */
const MERKER = [
  /^(?:export )?let (\w+)/gm,
  /^(?:export )?const (\w+)(?:: .+?)? = (?:\/\* @__PURE__ \*\/ )?new (?:Map|Set|WeakMap|WeakSet)(?:<.*>)?\(\)/gm,
  /^(?:export )?const (\w+)(?:: .+?)? = (?:\{\}|\[\]);?$/gm,
  /^(?:export )?const (\w+)(?:: .+?)? = (?:globalThis\b|keepAcrossReloads\()/gm,
];

const server = fileURLToPath(new URL("..", import.meta.url));
const dateien = (ordner: string): string[] =>
  readdirSync(ordner, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? dateien(join(ordner, e.name)) : [join(ordner, e.name)]));

const module = () =>
  dateien(server)
    .filter((datei) => datei.endsWith(".ts") && !/(^|[./-])test[.-]/.test(relative(server, datei)))
    .map((datei) => ({ name: relative(server, datei).replaceAll("\\", "/"), code: readFileSync(datei, "utf8") }));

it("jeder Merker auf Modulebene ist je Firma oder hier begründet", () => {
  const gefunden = module().flatMap(({ name, code }) => MERKER.flatMap((muster) => [...code.matchAll(muster)].map(([, merker]) => `${name}:${merker}`)));
  const neu = gefunden.filter((stelle) => !(stelle in OHNE_FIRMA));
  expect(neu, "Mit jeFirma(() => …) aus firmen/kontext.ts umhüllen oder hier mit Grund eintragen").toEqual([]);
  expect(Object.keys(OHNE_FIRMA).filter((stelle) => !gefunden.includes(stelle))).toEqual([]);
});

/*
 * Ein Prozess, der für alle Firmen arbeitet, meldet sich im Rahmen dessen, der ihn gestartet hat. Was danach läuft, eine Funktion aus
 * der Warteschlange etwa, sähe die Daten der falschen Firma: Sie muss mit `AsyncLocalStorage.bind` in ihrem Rahmen bleiben.
 */
const GETEILTE_PROZESSE: Readonly<Record<string, string>> = {
  "datei-prozess.ts": "Je Auftrag ein Prozess, die Antwort löst nur dessen Versprechen ein",
  "modules/firmen/anlegen.ts": "Betrifft alle Firmen und wählt sie selbst",
  "pdf-leser.ts": "Bindet jede Datei an die Anfrage, die sie braucht",
};

it("Antworten eines geteilten Prozesses laufen nicht in der Firma eines anderen Auftrags", () => {
  const gefunden = module().filter(({ code }) => /\bcreatePdfReader\(|\.on\("message"/.test(code));
  expect(gefunden.map(({ name }) => name).sort()).toEqual(Object.keys(GETEILTE_PROZESSE));
});
