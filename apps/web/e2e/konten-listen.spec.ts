import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { currentYear, SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Kontenplan, Salden je Kunde und Lieferant, Journal über einen Monat hinaus und die Dateien dazu mit den Daten aus dem Grundbestand.
 * Salden und Inhalte prüft konten-listen.test.ts mit eigenen Rechnungen.
 */

test.use({ storageState: SESSION });

const lade = async (page: Page, name: string) => {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name, exact: true }).click()]);
  return { name: download.suggestedFilename(), text: await readFile((await download.path())!, "utf8") };
};

test("Kontenplan: suchen, bebuchte Konten, Kontenblatt und Datei mit derselben Auswahl", async ({ page }) => {
  await gehe(page, "/konten");
  await page.getByRole("link", { name: "Kontenplan", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Kontenplan SKR0[34]$/ })).toBeVisible();
  const zeilen = page.getByRole("table").locator("tbody tr:not(.group-row)");
  await page.getByRole("searchbox", { name: "Konto suchen" }).fill("Telefon");
  await expect(page).toHaveURL(/suche=Telefon/);
  await expect(zeilen.first()).toContainText("Festnetz und Mobilfunk");
  const csv = await lade(page, "CSV");
  expect(csv.name).toMatch(/^Kontenplan-SKR0[34]-.+\.csv$/);
  expect(csv.text).toContain("Festnetz und Mobilfunk");
  expect(csv.text).not.toContain("Geld auf dem Bankkonto");

  await page.getByRole("searchbox", { name: "Konto suchen" }).fill("");
  await page.getByRole("link", { name: "Bebucht", exact: true }).click();
  await expect(page).toHaveURL(/nur=bebucht/);
  await zeilen.first().getByRole("link").click();
  await expect(page).toHaveURL(/\/konten\/\d{4}/);
  await expect(page.getByRole("link", { name: "PDF", exact: true })).toBeVisible();
});

test("Kontenrahmen wechseln: Vorschau der neuen Nummern, im gebuchten Jahr gesperrt", async ({ page }) => {
  await gehe(page, "/kontenplan");
  await page.getByRole("link", { name: /^Zu SKR0[34] wechseln$/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Von SKR0[34] zu SKR0[34]$/ })).toBeVisible();
  // Zum Jahreswechsel fehlt noch der Abschluss des alten Jahres, danach sperrt die erste Buchung
  await expect(page.getByText(YEAR < currentYear() ? /Erst das alte Jahr abschließen, dann umstellen/ : /Umstellen nur zum Jahreswechsel/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Auf SKR0[34] wechseln$/ })).toBeDisabled();
  const nummern = page.getByRole("region", { name: "Neue Nummern" }).locator("tbody tr");
  await expect(nummern.filter({ hasText: "Forderungen aus Lieferungen und Leistungen" })).toHaveCount(1);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Konten: Kunden und Lieferanten, kumuliert und als PDF", async ({ page }) => {
  await gehe(page, `/konten?jahr=${YEAR}&zeitraum=q1`);
  // Die Adresse setzt den Haken, deshalb `click` statt `check`
  await page.getByRole("checkbox", { name: "Auch Konten ohne Buchung zeigen" }).click();
  await expect(page).toHaveURL(/leer=ja/);
  await page.getByRole("checkbox", { name: "Kumuliert ab Jahresbeginn" }).click();
  await expect(page.getByRole("columnheader", { name: "Soll kumuliert" })).toBeVisible();
  await page.getByRole("link", { name: "Kunden", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Kunden ${YEAR}` })).toBeVisible();
  await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("jahr");
  const pdf = await page.request.get((await page.getByRole("link", { name: "PDF", exact: true }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await page.getByRole("table").locator("tbody").getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Kundenkonto" })).toBeVisible();
});

test("Buchungen: Jahr, freie Tage, Betrag und Leistungsdatum; am Handy ohne Überbreite", async ({ page }) => {
  await gehe(page, "/buchungen");
  const zeitraum = page.getByRole("combobox", { name: "Zeitraum" });
  await zeitraum.selectOption("jahr");
  await expect(page.getByRole("heading", { level: 1, name: /^Buchungen \d{4}$/ })).toBeVisible();
  const zaehler = page.getByRole("search", { name: "Buchungen filtern" }).getByRole("status");
  await page.getByRole("textbox", { name: "Betrag" }).fill("ab 1000");
  await expect(zaehler).toHaveText(/^[\d.]+ von [\d.]+ Buchungen$/);
  await expect(page).toHaveURL(/betrag=ab/);
  const csv = await lade(page, "CSV");
  expect(csv.name).toMatch(/^Journal-\d{4}-.+\.csv$/);
  expect(csv.text).toContain("Leistungsdatum;Herkunft;Buchungstext");
  await zeitraum.selectOption("frei");
  await expect(page.getByRole("form", { name: "Freier Zeitraum" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Nach Leistungsdatum" }).click();
  await expect(page).toHaveURL(/nach=leistung/);

  await page.setViewportSize(HANDY);
  for (const pfad of ["/buchungen?zeitraum=q1", "/kontenplan", "/kontenplan/wechsel", "/konten/kontakte"]) {
    await gehe(page, pfad);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), pfad).toBeLessThanOrEqual(0);
    expect(await axeVerstoesse(page), pfad).toEqual([]);
  }
});

test("Bank: die gezeigten Umsätze als CSV und für Excel", async ({ page }) => {
  await gehe(page, "/bank?konto=alle&filter=alle&bewegung=zugang");
  await page
    .locator(".konto-aktionen")
    .getByRole("button", { name: /Weitere|Aktionen/ })
    .click();
  const excel = page.getByRole("menuitem", { name: "Gezeigte Umsätze für Excel" });
  const datei = await page.request.get((await excel.getAttribute("href"))!);
  expect(datei.headers()["content-disposition"]).toMatch(/\.xlsx/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Gezeigte Umsätze als CSV" }).click()]);
  const text = await readFile((await download.path())!, "utf8");
  expect(text).toContain("Verwendungszweck");
  expect(text).not.toMatch(/;-\d+,\d{2};EUR;/);
});
