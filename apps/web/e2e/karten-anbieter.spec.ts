import { createServer, type Server } from "node:http";
import { pleoAntwort, pleoAttrappe } from "@haben/import/pleo-attrappe";
import { pliantAntwort, pliantAttrappe } from "@haben/import/pliant-attrappe";
import { expect, type Page, test } from "@playwright/test";
import { receiptJpeg } from "./belegbild.ts";
import { KARTEN_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/* Firmenkarten über nachgebaute Schnittstellen verbinden, in eigener Firma (e2e/durchlaeufe.ts). Die Regeln prüfen die Tests neben pleo.ts und pliant.ts. */

test.describe.configure({ mode: "serial" });

/** Der Tag in UTC wie im Abruf: Kurz nach Mitternacht kommt der neue erst mit dem nächsten */
const HEUTE = new Date().toISOString().slice(0, 10);
const pleo = pleoAttrappe({ vorzeichen: "plus", guthaben: 47_620 });
const pliant = pliantAttrappe({
  buchungen: [
    { nummer: 1, art: "BILL_PAYMENT/TOPUP", tag: HEUTE, wirkung: 50_000 },
    { nummer: 2, art: "TRANSACTION/PURCHASE", tag: HEUTE, wirkung: -4_990, haendler: "Bahnreise Süd" },
  ],
});
let apis: Server;
let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  const kauf = { family: "CARD_PURCHASE", subFamily: "ONLINE", settledAt: `${HEUTE}T00:30:00Z` };
  pleo.buchungen = [
    { ...kauf, id: "b1", wirkung: -2_380, haendler: "Schreibwaren Lindner", note: "Papier" },
    { ...kauf, id: "b2", wirkung: -990, haendler: "Hosting Nord", original: { currency: "USD", minors: 1_090 } },
  ];
  pleo.belege = [
    { id: "r1", buchung: "b1", createdAt: new Date().toISOString(), mimeType: "image/jpeg", bytes: await receiptJpeg(browser, "Schreibwaren Lindner") },
  ];
  apis = createServer(async (request, response) => {
    const teile: Buffer[] = [];
    for await (const teil of request) teile.push(teil as Buffer);
    const { method = "GET", headers, url = "/" } = request;
    const kopf = Object.entries(headers).flatMap(([name, wert]): [string, string][] => (typeof wert === "string" ? [[name, wert]] : []));
    const anfrage = new Request(`http://127.0.0.1:${KARTEN_PORT}${url}`, {
      method,
      headers: kopf,
      ...(method === "POST" ? { body: Buffer.concat(teile) } : {}),
    });
    const antwort = await (url.startsWith("/pliant/") ? pliantAntwort(pliant, anfrage) : pleoAntwort(pleo, anfrage));
    response.writeHead(antwort.status, Object.fromEntries(antwort.headers)).end(Buffer.from(await antwort.arrayBuffer()));
  });
  await new Promise<void>((fertig) => apis.listen(KARTEN_PORT, "127.0.0.1", fertig));
});

test.afterAll(async () => {
  await page.context().close();
  apis.closeAllConnections();
  await new Promise((fertig) => apis.close(fertig));
});

test("Einrichtung", async () => {
  await einrichten(page);
});

test("Pleo: erst die Richtung der Beträge bestätigen, dann Umsätze, Guthaben und Beleg", async () => {
  await gehe(page, "/bank/verbinden/pleo");
  await page.getByLabel("API-Schlüssel").fill("falscher-schluessel");
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(page.getByLabel("API-Schlüssel")).toHaveAccessibleDescription(/Invalid API key/);
  await page.getByLabel("API-Schlüssel").fill(pleo.schluessel);
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Speichern und abrufen" }).click();

  const frage = page.getByRole("region", { name: "Pleo: Stimmt die Richtung der Beträge?" });
  const lindner = frage.getByRole("listitem").filter({ hasText: "Schreibwaren Lindner" });
  await expect(lindner).toContainText(/-23,80\s€Geld raus/);
  expect(await axeVerstoesse(page)).toEqual([]);
  await frage.getByRole("button", { name: "Es ist andersherum" }).click();
  await expect(lindner).toContainText("Geld rein");
  await frage.getByRole("button", { name: "Zurück" }).click();
  await expect(lindner).toContainText("Geld raus");

  // Wer den Assistenten verlässt, findet die Frage auf der Bankseite wieder
  await page.setViewportSize(HANDY);
  await gehe(page, "/bank");
  await expect(lindner).toContainText("Geld raus");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await frage.getByRole("button", { name: "Richtung stimmt" }).click();
  await expect(page.getByText(/2 neue Umsätze im Konto „Pleo“.*1 neuer Beleg unter „Zu prüfen“/)).toBeVisible();
  await expect(frage).toBeHidden();
  await expect(page.getByText("Schreibwaren Lindner").first()).toBeVisible();

  await gehe(page, "/belege");
  await page
    .getByRole("link", { name: /Lindner/ })
    .first()
    .click();
  await expect(page.getByText("für diesen Umsatz hochgeladen")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Pliant: Umsätze und Guthaben ohne Rückfrage, wenn das Guthaben jede Buchung belegt", async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, "/bank/verbinden/pliant");
  await page.getByLabel("Client-ID").fill(pliant.clientId);
  await page.getByLabel("Client-Secret").fill("falsches-secret");
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(page.getByLabel("Client-ID")).toHaveAccessibleDescription(/Anmeldung abgelehnt/);
  await page.getByLabel("Client-Secret").fill(pliant.clientSecret);
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Speichern und abrufen" }).click();
  await expect(page.getByText(/2 neue Umsätze im Konto „Pliant“/)).toBeVisible();
  await expect(page.getByRole("region", { name: /Stimmt die Richtung/ })).toBeHidden();
  await gehe(page, "/bank");
  await expect(page.getByText("Bahnreise Süd").first()).toBeVisible();
  expect(pageErrors).toEqual([]);
});
