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
    { nummer: 3, art: "TRANSACTION/PURCHASE", tag: HEUTE, wirkung: -500, genannt: -700, haendler: "Tankstelle Nord" },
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

const richtung = (kauf: string) => page.getByRole("group", { name: new RegExp(`^Richtung: ${kauf}`) });
const gewaehlt = (kauf: string, name: string) => expect(richtung(kauf).getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");

test("Pleo: Vorschläge übernehmen, eine falsche Entscheidung ändern und einen fehlenden Betrag eintragen", async () => {
  await gehe(page, "/bank/verbinden/pleo");
  await page.getByLabel("API-Schlüssel").fill("falscher-schluessel");
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(page.getByLabel("API-Schlüssel")).toHaveAccessibleDescription(/Invalid API key/);
  await page.getByLabel("API-Schlüssel").fill(pleo.schluessel);
  await page.getByRole("button", { name: "Zugang prüfen" }).click();
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Speichern und abrufen" }).click();

  const wartend = page.getByRole("region", { name: "Pleo: 2 Buchungen warten auf deine Entscheidung" });
  await expect(wartend.getByRole("listitem").filter({ hasText: "Schreibwaren Lindner" })).toContainText(/23,80\s€/);
  await gewaehlt("Schreibwaren Lindner", "Raus");
  await gewaehlt("Hosting Nord", "Raus");
  expect(await axeVerstoesse(page)).toEqual([]);

  // Wer den Assistenten verlässt, findet die Buchungen auf der Bankseite wieder
  await page.setViewportSize(HANDY);
  await gehe(page, "/bank");
  await wartend.getByRole("button", { name: "Alle umdrehen" }).click();
  await gewaehlt("Schreibwaren Lindner", "Rein");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await wartend.getByRole("button", { name: "So übernehmen" }).click();
  await expect(page.getByText(/2 neue Umsätze im Konto „Pleo“.*1 neuer Beleg unter „Zu prüfen“/)).toBeVisible();
  await expect(wartend).toBeHidden();

  // Ein Kauf kommt dazu, und 3,00 € gehen ab, zu denen Pleo nichts nennt
  pleo.buchungen.push({
    ...{ id: "b3", family: "CARD_PURCHASE", subFamily: "ONLINE", settledAt: new Date().toISOString(), wirkung: -500, haendler: "Bahnhof Mitte" },
  });
  pleo.guthaben -= 800;
  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, "/bank");
  await page
    .getByRole("button", { name: /^(Jetzt|Alle) abrufen$/ })
    .first()
    .click();
  const einer = page.getByRole("region", { name: "Pleo: Eine Buchung wartet auf deine Entscheidung" });
  await expect(einer).toContainText(/änderte sich um -8,00\s€/);
  await expect(einer).toContainText(/Die Differenz von 3,00\s€ bleibt am Konto stehen/);
  await einer.getByRole("button", { name: "So übernehmen" }).click();
  const differenz = page.getByRole("group", { name: "Pleo: Differenz zum Guthaben" });
  await expect(differenz).toContainText(/3,00\s€ Differenz erklärt keine Buchung/);
  expect(await axeVerstoesse(page)).toEqual([]);

  await differenz.getByRole("button", { name: "Entscheidungen ansehen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Pleo: Entscheidungen" });
  for (const kauf of ["Schreibwaren Lindner", "Hosting Nord"])
    await dialog
      .getByRole("group", { name: new RegExp(`^Richtung: ${kauf}`) })
      .getByRole("button", { name: "Raus", exact: true })
      .click();
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Ändern" }).click();
  await expect(dialog.getByRole("button", { name: "Ändern" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Schließen", exact: true }).last().click();
  await expect(page.getByRole("link", { name: /Schreibwaren Lindner.*[-−]23,80\s€/ })).toBeVisible();

  await differenz.getByRole("button", { name: "Betrag eintragen …" }).click();
  const betrag = page.getByRole("dialog", { name: "Betrag von Hand eintragen" });
  await expect(betrag.getByLabel("Betrag (€)")).toHaveValue("-3,00");
  await betrag.getByLabel("Was war es?").fill("Gebühr laut Kontoauszug");
  await betrag.getByRole("button", { name: "Eintragen" }).click();
  await expect(differenz).toBeHidden();
  await expect(page.getByText(/Gebühr laut Kontoauszug · von Hand eingetragen/).first()).toBeVisible();

  await gehe(page, "/belege");
  await page
    .getByRole("link", { name: /Lindner/ })
    .first()
    .click();
  await expect(page.getByText("für diesen Umsatz hochgeladen")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Pliant: Was das Guthaben belegt, kommt ohne Rückfrage, das Übrige wartet mit seinem Grund", async () => {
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
  await gehe(page, "/bank");
  await expect(page.getByText("Bahnreise Süd").first()).toBeVisible();
  const wartend = page.getByRole("region", { name: "Pliant: Eine Buchung wartet auf deine Entscheidung" });
  await expect(wartend.getByRole("listitem")).toContainText(/Tankstelle Nord.*nennt für „Kartenzahlung“ -7,00\s€, dabei änderte sich das Guthaben um -5,00\s€/);
  await expect(wartend.getByLabel("Betrag in Euro: Tankstelle Nord")).toHaveValue("5,00");
  expect(await axeVerstoesse(page)).toEqual([]);
  await wartend.getByRole("button", { name: "So übernehmen" }).click();
  await expect(page.getByText(/1 neuer Umsatz im Konto „Pliant“/)).toBeVisible();
  await expect(wartend).toBeHidden();
  expect(pageErrors).toEqual([]);
});
