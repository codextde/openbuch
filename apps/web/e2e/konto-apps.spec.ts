import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { receiptJpeg } from "./belegbild.ts";
import { currentDay } from "./daten.ts";
import { KONTO_APPS_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/* SumUp und Qonto über ihre nachgebauten Schnittstellen verbinden, in eigener Firma (e2e/durchlaeufe.ts). Die Regeln prüfen psp.test.ts, qonto.test.ts und qonto-belege.test.ts. */

test.describe.configure({ mode: "serial" });

const HEUTE = currentDay();
const SCHLUESSEL = ["sup", "sk", "e2eBeispielSchluessel"].join("_");
let apps: Server;
let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  const bild = await receiptJpeg(browser, "Schreibwaren Lindner");
  apps = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${KONTO_APPS_PORT}`);
    const json = (status: number, wert: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(wert));
    const { authorization } = request.headers;
    if (url.pathname === "/datei") return authorization ? json(400, {}) : response.writeHead(200, { "content-type": "image/jpeg" }).end(bild);
    if (url.pathname === "/v1.0/merchants/MTEST1/payouts") {
      if (authorization !== `Bearer ${SCHLUESSEL}`) return json(401, { message: "Unauthorized" });
      const zeile = { type: "PAYOUT", date: HEUTE, currency: "EUR", status: "SUCCESSFUL", reference: "E2E1" };
      return json(200, [{ ...zeile, id: 1, amount: 98.6, fee: 1.4, transaction_code: "TE2E1" }]);
    }
    if (authorization !== "firma-1:e2e-geheim") return json(401, { errors: [{ code: "unauthorized", detail: "Invalid credentials" }] });
    if (url.pathname === "/v2/organization")
      return json(200, {
        organization: { slug: "firma-1", bank_accounts: [{ id: "k1", iban: "DE29100100100987654321", name: "Qonto", currency: "EUR", status: "active" }] },
      });
    const umsatz = {
      id: "q1",
      amount: 23.8,
      side: "debit",
      operation_type: "card",
      currency: "EUR",
      label: "Schreibwaren Lindner",
      settled_at: `${HEUTE}T00:30:00.000Z`,
      status: "completed",
    };
    const attachments = url.searchParams.has("includes[]") ? [{ id: "d1", file_name: "lindner.jpg", url: `http://127.0.0.1:${KONTO_APPS_PORT}/datei` }] : null;
    return json(200, { transactions: [{ ...umsatz, attachments }], meta: { next_page: null } });
  });
  await new Promise<void>((fertig) => apps.listen(KONTO_APPS_PORT, "127.0.0.1", fertig));
});

test.afterAll(async () => {
  await page.context().close();
  apps.closeAllConnections();
  await new Promise((fertig) => apps.close(fertig));
});

test("Einrichtung", async () => {
  await einrichten(page);
});

test("SumUp: Zugang prüfen, erster Abruf, Zahlung mit Gebühr und Auszahlung im Konto", async () => {
  await gehe(page, "/bank/verbinden/sumup");
  await page.getByLabel("API-Schlüssel").fill(SCHLUESSEL);
  await page.getByLabel("Händlernummer").fill("mtest1");
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(page.getByText("MTEST1").first()).toBeVisible();
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Speichern und abrufen" }).click();
  await expect(page.getByText(/3 neue Umsätze/).first()).toBeVisible();
});

test("Qonto: falscher Schlüssel am Feld, dann Umsatz und Beleg, verbunden und wieder getrennt", async () => {
  await gehe(page, "/bank/qonto");
  await page.getByLabel("Login").fill("firma-1");
  await page.getByLabel("Geheimer Schlüssel").fill("falsch");
  await page.getByRole("checkbox", { name: "Umsätze abrufen" }).check();
  await page.getByRole("button", { name: "Verbinden und abrufen" }).click();
  await expect(page.getByLabel("Geheimer Schlüssel")).toHaveAccessibleDescription(/Invalid credentials/);
  await page.getByLabel("Geheimer Schlüssel").fill("e2e-geheim");
  await page.getByRole("button", { name: "Verbinden und abrufen" }).click();
  await expect(page.getByText("Qonto: 1 neuer Umsatz, 1 neuer Beleg.")).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.setViewportSize(HANDY);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("region", { name: "firma-1" }).getByRole("listitem").filter({ hasText: "zu prüfen" }).getByRole("link").click();
  await expect(page.getByText("für diesen Umsatz hochgeladen")).toBeVisible();

  await gehe(page, "/bank/qonto");
  await page.getByRole("button", { name: "Trennen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Trennen" }).click();
  await expect(page.getByRole("heading", { name: "Qonto verbinden" })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
