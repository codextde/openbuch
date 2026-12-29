import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { angabeLesen, FESTE_ANGABEN } from "../../openbuch/rechte/freigabe.ts";
import { bereichDerFunktion, bereichDerRoute, FUNKTIONEN, ROUTEN } from "./zuordnung.ts";

/*
 * Jede Server Function und jede API-Route steht mit ihrem Bereich in funktionen.json oder routen.json. Fehlt eine neue,
 * bleibt sie zwar beim Inhaber, dieser Test verlangt aber die bewusste Entscheidung: „inhaber“ oder ein Bereich.
 */

const server = fileURLToPath(new URL("..", import.meta.url));
const api = fileURLToPath(new URL("../../routes/api", import.meta.url));

const funktionen = readdirSync(join(server, "functions"))
  .filter((datei) => datei.endsWith(".ts") && !datei.endsWith(".test.ts"))
  .flatMap((datei) => {
    const code = readFileSync(join(server, "functions", datei), "utf8");
    return [...code.matchAll(/export const (\w+) = createServerFn\(\{ method: "(\w+)" \}\)([\s\S]*?)\.handler\(/g)].map(([, name, method, kette]) => ({
      id: `${datei.replace(/\.ts$/, "")}:${name}`,
      method,
      middleware: kette!.match(/\.middleware\(\[(\w+)\]\)/)?.[1] ?? null,
    }));
  });

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const routen = [
  ...walk(api).map((pfad) =>
    relative(api, pfad)
      .replaceAll("\\", "/")
      .replace(/\.ts$/, "")
      .replaceAll(/([^/])\.(?=[^/])/g, "$1/"),
  ),
  "manifest.webmanifest",
];

const angabenVon = (tabelle: Readonly<Record<string, string>>, praefixe: readonly string[]) =>
  Object.entries(tabelle).filter(([id]) => praefixe.some((praefix) => id.startsWith(praefix)));

describe("Zuordnung der Server Functions und Routen zu Bereichen", () => {
  it("jede Server Function steht genau einmal in funktionen.json", () => {
    const fehlt = funktionen.filter(({ id }) => !(id in FUNKTIONEN)).map(({ id }) => `"${id}": "inhaber",`);
    expect(fehlt, "Trag diese Zeilen in server/rechte/funktionen.json ein, mit dem passenden Bereich statt „inhaber“, wo es einen gibt").toEqual([]);
    const ids = new Set(funktionen.map(({ id }) => id));
    expect(Object.keys(FUNKTIONEN).filter((id) => !ids.has(id))).toEqual([]);
    const zeilen = readFileSync(join(server, "rechte", "funktionen.json"), "utf8").match(/^\s+"[^"]+":/gm) ?? [];
    expect(zeilen.length).toBe(Object.keys(FUNKTIONEN).length);
  });

  it("jede API-Route steht in routen.json, dazu höchstens Unterfälle einer Route", () => {
    expect(routen.filter((id) => !(id in ROUTEN))).toEqual([]);
    const unterfaelle = Object.keys(ROUTEN).filter((id) => !routen.includes(id));
    expect(unterfaelle).toEqual(["vorschaubild/beleg/$id", "vorschaubild/rechnung/$id"]);
  });

  it("jede Angabe ist gültig", () => {
    for (const [id, angabe] of [...Object.entries(FUNKTIONEN), ...Object.entries(ROUTEN)])
      expect((FESTE_ANGABEN as readonly string[]).includes(angabe) || angabeLesen(angabe) !== null, `${id}: ${angabe}`).toBe(true);
  });

  it("öffentlich ist nur, was keine Sitzung prüft", () => {
    for (const { id, middleware } of funktionen) expect(FUNKTIONEN[id] === "oeffentlich", id).toBe(middleware === null);
  });

  it("„konto“ nur an authMiddleware und nur in den Dateien für das eigene Konto", () => {
    const konto = funktionen.filter(({ id }) => FUNKTIONEN[id] === "konto");
    for (const { id, middleware } of konto) {
      expect(middleware, id).toBe("authMiddleware");
      expect(id.split(":")[0], id).toBe("eigenes-konto");
    }
  });

  it("Zugangsdaten, Zertifikat, API-Tokens, Umzug und Betrieb bleiben beim Inhaber", () => {
    const nurInhaber = [
      "certificate:",
      "mcp:",
      "webhooks:",
      "mail:",
      "inbox:getInbox",
      "inbox:saveInbox",
      "inbox:removeInbox",
      "inbox:fetchInboxNow",
      "oauth:getOAuthConsent",
      "oauth:decide",
      "backup:",
      "integrity:",
      "etsy:",
      "stores:",
    ];
    const dazu = [
      "amazon:",
      "zahlungsdienstleister:",
      "ablage:",
      "bank-verbindungen:",
      "bankverbindungen:",
      "ebay-loeschung:",
      "wiso-gobd:",
      "sevdesk-export:",
    ];
    // Ja oder nein für die Bankseite, und die Auswahl mit Namen und IBAN, die ohnehin auf jeder Rechnung steht
    const ohneGeheimnis = new Set(["amazon:amazonSpEingerichtetFn", "bankverbindungen:getBankverbindungAuswahl"]);
    const zugangsdaten = angabenVon(FUNKTIONEN, [...nurInhaber, ...dazu]).filter(([id]) => !ohneGeheimnis.has(id) && !id.startsWith("inbox:getInboxOutgoing"));
    for (const [id, angabe] of zugangsdaten) expect(angabe, id).toBe("inhaber");
    for (const id of ["fints:connectFints", "bank:connectBank", "bank:saveEnableBanking", "vivid:connectVivid", "documents:saveExtractionKeyFn"])
      expect(FUNKTIONEN[id], id).toBe("inhaber");
  });

  it("Lohn erreicht nur, wer das Recht „Lohn“ hat", () => {
    const lohn = [
      ...angabenVon(FUNKTIONEN, ["lohn:", "lsta:", "lstb:", "sv-meldungen:", "sepa:getLohn", "sepa:createLohn"]),
      ...angabenVon(ROUTEN, ["lohn/", "sv-"]),
    ];
    expect(lohn.length).toBeGreaterThan(20);
    for (const [id, angabe] of lohn) for (const gruppe of angabe.split(" ")) expect(gruppe.split("+"), id).toContain("lohn");
  });

  it("Senden an ELSTER verlangt immer das Recht dazu", () => {
    const sendet = Object.entries(FUNKTIONEN).filter(([id]) => /:(submit|sendFinanzamt|storno.*Lstb)/.test(id));
    expect(sendet.length).toBeGreaterThan(8);
    for (const [id, angabe] of sendet)
      for (const gruppe of angabe.split(" ")) expect(gruppe === "inhaber" || gruppe.split("+").includes("elster"), `${id}: ${angabe}`).toBe(true);
  });

  it("was bucht, verlangt „buchen“, nicht nur „belege“", () => {
    for (const id of [
      "documents:bookDocumentFn",
      "documents:cancelDocumentFn",
      "documents:bookDocumentWithTransactionFn",
      "beleg-verrechnung:settleDocumentsFn",
    ])
      expect(FUNKTIONEN[id], id).toBe("buchen");
    for (const { id, method } of funktionen.filter(({ id }) => id.startsWith("dauerbelege:")))
      expect(FUNKTIONEN[id], id).toBe(method === "GET" ? "belege" : "buchen");
  });
});

describe("Bereich zu einer Anfrage", () => {
  it("nimmt die Angaben aus dem Build", () => {
    expect(bereichDerFunktion({ name: "getBankOverview", filename: "src/server/functions/bank.ts" })).toBe("bank");
    expect(bereichDerFunktion({ name: "getBankOverview", filename: "src/anderswo/bank.ts" })).toBeUndefined();
    expect(bereichDerFunktion({ name: "constructor", filename: "src/server/functions/bank.ts" })).toBeUndefined();
    expect(bereichDerFunktion(undefined)).toBeUndefined();
  });

  it("findet die Route zum Pfad und nimmt bei kodierten Teilen nie einen anderen Bereich", () => {
    expect(bereichDerRoute("/api/lohn/abrechnung/abc")).toBe("lohn");
    expect(bereichDerRoute("/api/vorschaubild/beleg/abc")).toBe("belege");
    expect(bereichDerRoute("/api/vorschaubild/%62eleg/abc")).toBe("inhaber");
    expect(bereichDerRoute("/api/%6cohn/abrechnung/abc")).toBeUndefined();
    expect(bereichDerRoute("/api/archiv/auftragsdatei/abc")).toBe("buchhaltung");
    expect(bereichDerRoute("/einstellungen")).toBeUndefined();
  });
});
