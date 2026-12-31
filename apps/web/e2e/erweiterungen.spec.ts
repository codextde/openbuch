import { mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { TESTSCHLUESSEL, type Testbestellung, testshop } from "@haben/import/testshop";
import { expect, type Page, test } from "@playwright/test";
import { starteCloudServer, TESTCLIENT, type Testcloud } from "../src/server/modules/belegordner/test-cloud.ts";
import { BELEGORDNER, CLOUD_PORT, SHOP_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Webshop, Belegordner und die Seite Erweiterungen in eigener, leerer Datenbank (docs/webshops.md, docs/belegordner.md). Den Shop baut
 * @haben/import/testshop auf SHOP_PORT nach, die Cloud test-cloud.ts auf CLOUD_PORT. Umsatzsteuer, Erstattungen, Zahlungen und Fehlerfälle prüfen modules/shops und
 * modules/belegordner; hier zählt der Weg über die Oberfläche.
 */

test.describe.configure({ mode: "serial" });

const ERWEITERUNGEN = "/einstellungen?bereich=erweiterungen";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Vor einer Stunde, aber nicht im Vormonat: So liegt die Bestellung immer nach „Bestellungen ab“ */
const JETZT = new Date();
const bezahlt = new Date(Math.max(JETZT.getTime() - 3_600_000, new Date(JETZT.getFullYear(), JETZT.getMonth(), 1).getTime())).toISOString();

const bestellung = (id: number, waehrung = "EUR"): Testbestellung => ({
  id,
  nummer: `B-${id}`,
  bestellt: bezahlt,
  bezahlt,
  verschickt: bezahlt,
  geaendert: bezahlt,
  waehrung,
  zahlungsart: "woocommerce_payments",
  gebuehr: 85,
  positionen: [
    { name: "Kaffee 1 kg", brutto: 1999, satz: 7 },
    { name: "Tasse", brutto: 1490, satz: 19 },
  ],
});

let page: Page;
let pageErrors: string[] = [];
let server: Server;
let cloud: Testcloud;

test.beforeAll(async ({ browser }) => {
  await rm(BELEGORDNER, { recursive: true, force: true });
  await mkdir(join(BELEGORDNER, "Scanner"), { recursive: true });
  const shop = testshop({ bestellungen: [bestellung(1001), bestellung(1002, "CHF")] });
  server = createServer(async (request, response) => {
    const antwort = await shop(`http://127.0.0.1:${SHOP_PORT}${request.url}`, { headers: request.headers as Record<string, string> });
    response.writeHead(antwort.status, Object.fromEntries(antwort.headers)).end(Buffer.from(await antwort.arrayBuffer()));
  });
  await new Promise<void>((fertig) => server.listen(SHOP_PORT, "127.0.0.1", fertig));
  cloud = await starteCloudServer({ port: CLOUD_PORT });
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => {
  await page?.context().close();
  server?.closeAllConnections();
  server?.close();
  await cloud?.schliessen();
  await rm(BELEGORDNER, { recursive: true, force: true });
});

test("Einrichtung, noch nichts verbunden", async () => {
  await einrichten(page);
  await gehe(page, ERWEITERUNGEN);
  await expect(page.getByRole("heading", { name: "Shops und Marktplätze" })).toBeVisible();
  await page.getByRole("button", { name: "Nur meine" }).click();
  await expect(page.getByText("Noch ist nichts verbunden.")).toBeVisible();
  await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
  await page.getByRole("searchbox", { name: "Suche" }).fill("wordpress");
  await expect(page.getByText("1 von 32 Erweiterungen")).toBeVisible();
  await page.getByRole("link", { name: "WooCommerce einrichten" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Webshops" })).toBeVisible();
});

test("Shop: ein falscher Schlüssel steht am Feld, der richtige verbindet", async () => {
  await page.getByRole("button", { name: "Shop verbinden" }).click();
  const formular = page.getByRole("form", { name: "Shop verbinden" });
  await formular.getByLabel("Name", { exact: true }).fill("Kaffeeladen");
  await formular.getByLabel("Adresse des Shops").fill("https://shop.example");
  await formular.getByLabel("Consumer Key").fill("ck_falsch_0000000000");
  await formular.getByLabel("Consumer Secret").fill(TESTSCHLUESSEL.geheimnis);
  await formular.getByRole("button", { name: "Prüfen und verbinden" }).click();
  await expect(formular.getByRole("alert").or(formular.locator("[aria-invalid=true]")).first()).toBeVisible();
  await formular.getByLabel("Consumer Key").fill(TESTSCHLUESSEL.schluessel);
  await formular.getByLabel("Consumer Secret").fill(TESTSCHLUESSEL.geheimnis);
  await formular.getByRole("button", { name: "Prüfen und verbinden" }).click();
  await expect(page.getByRole("heading", { name: "Kaffeeladen" })).toBeVisible();
});

test("Shop: Bestellung wird Rechnung, die in Franken wartet auf eine Antwort", async () => {
  await page.getByRole("button", { name: "Jetzt abgleichen" }).click();
  await expect(page.getByText("Abgeglichen.")).toBeVisible({ timeout: 60_000 });
  const uebernommen = page.getByRole("region", { name: "Zuletzt übernommen" });
  await expect(uebernommen.getByRole("row", { name: /Bestellung B-1001.*Zugeordnet.*34,89/ })).toBeVisible();
  const offen = page.getByRole("article", { name: "Bestellung B-1002" });
  await expect(offen).toContainText("CHF");
  expect(await axeVerstoesse(page)).toEqual([]);
  await offen.getByRole("button", { name: "Nicht übernehmen" }).click();
  await expect(offen).toHaveCount(0);
  await uebernommen.getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Rechnung");
  await expect(page.getByRole("definition").filter({ hasText: "34,89" })).toBeVisible();
  await expect(page.getByText("Bezahlt", { exact: true }).first()).toBeVisible();
});

test("Belegordner: jede Datei kommt einmal, danach liegt sie im Unterordner", async () => {
  const alt = new Date(Date.now() - 60_000);
  for (const [name, inhalt] of [
    ["Quittung.png", PNG],
    ["Kopie.png", PNG],
    ["notiz.docx", Buffer.from("kein Beleg")],
  ] as const) {
    await writeFile(join(BELEGORDNER, "Scanner", name), inhalt);
    await utimes(join(BELEGORDNER, "Scanner", name), alt, alt);
  }
  await gehe(page, "/einstellungen/belegordner");
  await page.getByRole("button", { name: "Ordner hinzufügen" }).click();
  const formular = page.getByRole("form", { name: "Belegordner hinzufügen" });
  await formular.getByLabel("Name", { exact: true }).fill("Scanner");
  await formular.getByLabel("Ordner", { exact: true }).selectOption("Scanner");
  await formular.getByRole("button", { name: "Prüfen und speichern" }).click();
  await page.getByRole("button", { name: "Jetzt nachsehen" }).click();
  const tabelle = page.getByRole("table", { name: "Letzte Dateien aus Scanner" });
  await expect(tabelle.getByRole("row", { name: /notiz\.docx.*Abgelehnt/ })).toBeVisible({ timeout: 30_000 });
  await expect(tabelle.getByText("Übernommen")).toHaveCount(1);
  await expect(tabelle.getByText("War schon da")).toHaveCount(1);
  expect((await readdir(join(BELEGORDNER, "Scanner"))).sort()).toEqual(["notiz.docx", "Übernommen"].sort());
  expect(await readdir(join(BELEGORDNER, "Scanner", "Übernommen"))).toHaveLength(2);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Belegordner in Dropbox: anmelden, Ordner öffnen, Beleg holen, nach dem Entzug neu anmelden", async () => {
  const eltern = cloud.lege("Rechnungen", null);
  cloud.lege("Hosting.png", Buffer.concat([PNG, Buffer.from([1])]), { eltern });
  await gehe(page, "/einstellungen/belegordner");
  await page.getByRole("button", { name: "Ordner hinzufügen" }).click();
  const formular = page.getByRole("form", { name: "Belegordner hinzufügen" });
  await formular.getByLabel("Wo liegt der Ordner?").click();
  await page.getByRole("option", { name: "Dropbox" }).click();
  await formular.getByLabel("App key").fill(TESTCLIENT.clientId);
  await formular.getByLabel("App secret").fill(TESTCLIENT.clientSecret);
  expect(await axeVerstoesse(page)).toEqual([]);
  await formular.getByRole("button", { name: "Bei Dropbox anmelden" }).click();
  await expect(formular.getByText("Angemeldet als max@firma.example")).toBeVisible({ timeout: 30_000 });
  await formular.getByRole("button", { name: "Rechnungen öffnen" }).click();
  await expect(formular.getByText("Keine Unterordner")).toBeVisible();
  await formular.getByLabel("Name", { exact: true }).fill("Dropbox");
  await formular.getByRole("button", { name: "Prüfen und speichern" }).click();
  const karte = page.getByRole("region", { name: "Dropbox" });
  await expect(karte.getByText("Rechnungen in Dropbox (max@firma.example)")).toBeVisible();
  await karte.getByRole("button", { name: "Jetzt nachsehen" }).click();
  await expect(karte.getByRole("table").getByRole("row", { name: /Hosting\.png/ })).toBeVisible({ timeout: 30_000 });
  expect(cloud.pfade()).toEqual(["Rechnungen/Übernommen/Hosting.png"]);

  cloud.stoerung.entzogen = true;
  await karte.getByRole("button", { name: "Jetzt nachsehen" }).click();
  await expect(karte.getByText(/^Dropbox hat den Zugriff auf max@firma\.example beendet/).first()).toBeVisible({ timeout: 30_000 });
  cloud.stoerung = {};
  await karte.getByRole("button", { name: "Neu anmelden" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Bei Dropbox anmelden" }).click();
  await expect(karte.getByRole("button", { name: "Jetzt nachsehen" })).toBeVisible({ timeout: 30_000 });
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await bestaetigen(page, "Entfernen");
  await expect(karte).toHaveCount(0);
  expect(cloud.widerrufen).toHaveLength(1);
});

test("Erweiterungen: Stand beider Verbindungen, trennen lässt die Belege stehen", async () => {
  await gehe(page, ERWEITERUNGEN);
  await page.getByRole("button", { name: "Nur meine" }).click();
  await expect(page.getByText(/^2 von \d+ Erweiterungen$/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "WooCommerce" }).getByText("Verbunden").first()).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.getByRole("button", { name: "Kaffeeladen trennen" }).click();
  await bestaetigen(page, "Trennen");
  await expect(page.getByText(/^1 von \d+ Erweiterungen$/)).toBeVisible();
  await gehe(page, "/einstellungen/webshops");
  await expect(page.getByText("Getrennt")).toBeVisible();
  await expect(page.getByRole("row", { name: /Bestellung B-1001/ })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
