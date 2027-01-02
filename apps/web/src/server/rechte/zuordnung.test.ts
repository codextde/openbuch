import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BEREICHE, VORLAGEN } from "../../openbuch/rechte/bereiche.ts";
import { angabeLesen, FESTE_ANGABEN, freigeben } from "../../openbuch/rechte/freigabe.ts";
import { SEITEN } from "../../openbuch/rechte/seiten.ts";
import { darfHochladen } from "./konto.ts";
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
  "hilfe/$",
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

  it("„konto“ nur an authMiddleware und nur in den Dateien für das eigene Konto, dazu die Seiten ohne Firma", () => {
    const konto = funktionen.filter(({ id }) => FUNKTIONEN[id] === "konto" && !id.startsWith("firmen:"));
    for (const { id, middleware } of konto) {
      expect(middleware, id).toBe("authMiddleware");
      expect(["eigenes-konto", "benachrichtigungen", "meine-unterlagen", "openbuch-app"], id).toContain(id.split(":")[0]);
    }
  });

  it("firmenMiddleware kennt nur die Anmeldung: Sie steht nur in firmen.ts, und was dort verwaltet, prüft es selbst", () => {
    const ohneFirma = funktionen.filter(({ middleware }) => middleware === "firmenMiddleware");
    expect(ohneFirma.map(({ id }) => id)).toEqual(funktionen.filter(({ id }) => id.startsWith("firmen:")).map(({ id }) => id));
    const code = readFileSync(join(server, "functions", "firmen.ts"), "utf8");
    for (const { id } of ohneFirma) {
      const handler = code.split(`export const ${id.split(":")[1]} = `)[1]!.split("\nexport const ")[0]!;
      expect(handler.includes("await verlangeVerwaltung(context.person.id);"), id).toBe(FUNKTIONEN[id] === "inhaber");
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
    // Ja oder nein für die Bankseite, Abrufe über eine bestehende Verbindung, und die Auswahl mit Namen und IBAN, die ohnehin
    // auf jeder Rechnung steht
    const ohneGeheimnis = [
      /^amazon:amazon(SpEingerichtet|Datenabruf)/,
      /^zahlungsdienstleister:(syncPspNow|backfillPspBankCreditsFn)$/,
      /^stores:takeOverStorePayoutFn$/,
      /^bankverbindungen:getBankverbindungAuswahl$/,
      /^inbox:getInboxOutgoing/,
    ];
    const zugangsdaten = angabenVon(FUNKTIONEN, [...nurInhaber, ...dazu]).filter(([id]) => !ohneGeheimnis.some((muster) => muster.test(id)));
    for (const [id, angabe] of zugangsdaten) expect(angabe, id).toBe("inhaber");
    for (const id of ["fints:connectFints", "bank:connectBank", "bank:saveEnableBanking", "vivid:connectVivid", "documents:saveExtractionKeyFn"])
      expect(FUNKTIONEN[id], id).toBe("inhaber");
  });

  it("Lohn erreicht nur, wer das Recht „Lohn“ hat", () => {
    const lohn = [
      ...angabenVon(FUNKTIONEN, [
        "lohn:",
        "lohn-",
        "lohnbezuege:",
        "krankenkassen:",
        "lohnbuero:",
        "lsta:",
        "lstb:",
        "sv-meldungen:",
        "sepa:getLohn",
        "sepa:createLohn",
      ]),
      ...angabenVon(ROUTEN, ["lohn/", "lohnbuchung/", "sv-"]),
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

  it("wer ein Formular mit Dateien abschicken darf, darf sie auch über /api/hochladen in Teilen hochladen", () => {
    // Dateien prüft jede Funktion selbst oder mit einem Helfer aus server/functions
    const codes = readdirSync(join(server, "functions"))
      .filter((datei) => datei.endsWith(".ts") && !datei.endsWith(".test.ts"))
      .map((datei) => ({ datei: datei.replace(/\.ts$/, ""), code: readFileSync(join(server, "functions", datei), "utf8") }));
    const helfer = codes.flatMap(({ code }) =>
      code
        .split(/\n(?=(?:export )?(?:async )?(?:function|const) )/)
        .filter((teil) => teil.includes("instanceof FormData") && !teil.includes("createServerFn("))
        .map((teil) => teil.match(/(?:function|const) (\w+)/)![1]!),
    );
    const mitDateien = codes.flatMap(({ datei, code }) =>
      [...code.matchAll(/export const (\w+) = createServerFn\(([\s\S]*?)\.handler\(/g)]
        .filter(([, , kette]) => kette!.includes("instanceof FormData") || helfer.some((name) => new RegExp(`\\b${name}\\b`).test(kette!)))
        .map(([, name]) => `${datei}:${name}`),
    );
    expect(mitDateien.length).toBeGreaterThan(35);
    expect(mitDateien).toContain("lohnbuero:lohnbuchungBuchenFn");
    for (const id of mitDateien.filter((id) => FUNKTIONEN[id] !== "inhaber"))
      for (const gruppe of angabeLesen(FUNKTIONEN[id]!)!) {
        const konto = { role: "mitarbeiter" as const, rechte: Object.fromEntries(gruppe.map(({ bereich }) => [bereich, "bearbeiten" as const])) };
        expect(freigeben(konto, "inhaber", ROUTEN.hochladen, "bearbeiten"), `${id} mit ${JSON.stringify(konto.rechte)}`).not.toBeNull();
        expect(darfHochladen(konto), id).toBe(true);
      }
  });

  it("wer nur im Laden verkauft, kommt an keine Umsätze früherer Tage, an nichts fürs Finanzamt und an keine Einrichtung", () => {
    const { rechte } = VORLAGEN.find((v) => v.key === "laden")!;
    const darf = (angabe: string | undefined, stufe: "lesen" | "bearbeiten") => freigeben({ role: "mitarbeiter", rechte }, "inhaber", angabe, stufe) !== null;
    const kasse = funktionen.filter(({ id }) => id.startsWith("ladenkasse"));
    const verwehrt = kasse.filter(({ id, method }) => !darf(FUNKTIONEN[id], method === "GET" ? "lesen" : "bearbeiten")).map(({ id }) => id.split(":")[1]!);
    for (const name of ["getKassenpruefung", "bereiteKassenexportVorFn", "getKassenmitteilung", "merkeKassenmitteilungFn", "bucheKassendifferenzFn"])
      expect(verwehrt, name).toContain(name);
    for (const { id } of kasse.filter(({ id: alle }) => alle.startsWith("ladenkasse-einrichten:"))) expect(verwehrt, id).toContain(id.split(":")[1]);
    expect(darf(ROUTEN["ladenkasse/finanzamt"], "lesen")).toBe(false);
    for (const name of ["erfasseWareFn", "bezahleFn", "schliesseKassentagFn", "kassiereRechnungFn", "sucheRechnungFuerKasse"])
      expect(verwehrt, name).not.toContain(name);
    // Keine Funktion listet alle offenen Rechnungen; die Suche nimmt eine genaue Nummer
    expect(kasse.map(({ id }) => id)).not.toContain("ladenkasse:getRechnungenFuerKasse");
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

describe("Seiten und ihre Abfragen", () => {
  const seiten = fileURLToPath(new URL("../../routes/_app", import.meta.url));
  const angaben = new Map(Object.entries(FUNKTIONEN).map(([id, angabe]) => [id.split(":")[1]!, angabe]));
  // Die Einstellungen laden für Mitarbeiter je Bereich etwas anderes (openbuch/rechte/einstellungen.ts)
  const ohne = new Set(["/einstellungen"]);

  it("was der Loader einer Seite abruft, darf jeder, der die Seite öffnet", () => {
    let geprueft = 0;
    for (const datei of walk(seiten).filter((pfad) => pfad.endsWith(".tsx"))) {
      const code = readFileSync(datei, "utf8");
      const adresse = code.match(/createFileRoute\("\/_app([^"]*)"\)/)?.[1];
      const angabe = adresse && SEITEN[adresse.replaceAll(/_(?=\/)/g, "").replace(/(.)\/$/, "$1")];
      if (!angabe || ohne.has(adresse) || !angabeLesen(angabe)) continue;
      const loader = code.match(/\n {2}loader:([\s\S]*?)\n {2}\w/)?.[1] ?? "";
      const abfragen = [...new Set([...loader.matchAll(/\b(\w+)\(/g)].map(([, name]) => name!))].filter((name) => angaben.has(name));
      for (const gruppe of angabeLesen(angabe)!) {
        // Mit der kleinsten Stufe, die es für den Bereich gibt
        const rechte = Object.fromEntries(gruppe.map(({ bereich, fest }) => [bereich, fest ?? BEREICHE[bereich].stufen[0]]));
        for (const name of abfragen) {
          expect(
            freigeben({ role: "mitarbeiter", rechte }, "inhaber", angaben.get(name), "lesen"),
            `${adresse} mit ${JSON.stringify(rechte)}: ${name}`,
          ).not.toBeNull();
          geprueft += 1;
        }
      }
    }
    expect(geprueft).toBeGreaterThan(80);
  });

  it("die Einstellungen laden mit dem Recht „Einstellungen“ allein", () => {
    const code = ["../../openbuch/rechte/einstellungen.ts", "../../routes/_app/-einstellungen-gestaltung.ts", "../../routes/_app/-stammdaten-daten.ts"]
      .map((datei) =>
        readFileSync(new URL(datei, import.meta.url), "utf8").replace(/^[\s\S]*?async function lade(FuerMitarbeiter[\s\S]*?async function ladeE)?/, ""),
      )
      .join("\n");
    const abfragen = [...new Set([...code.matchAll(/\b(\w+)\(/g)].map(([, name]) => name!))].filter((name) => angaben.has(name));
    expect(abfragen.length).toBeGreaterThan(12);
    for (const name of abfragen)
      expect(freigeben({ role: "mitarbeiter", rechte: { einstellungen: "lesen" } }, "inhaber", angaben.get(name), "lesen"), name).not.toBeNull();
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
