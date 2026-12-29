import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Auswertungen › Offene Posten mit den Rechnungen aus dem Grundbestand: gruppieren, suchen, sortieren, Stichtag, Export mit
 * derselben Auswahl. Zahlungen, Mahnstufen und Beträge prüft offene-posten-liste.test.ts mit eigenen Rechnungen.
 */

test.use({ storageState: SESSION });

const tabelle = (page: Page) => page.getByRole("table", { name: "Rechnungen je Kunde" });
const gruppen = (page: Page) => tabelle(page).getByRole("button", { expanded: true });

test("Offene Posten: suchen, zuklappen, Stand und Export mit derselben Auswahl", async ({ page }) => {
  await gehe(page, "/auswertungen");
  await page.getByRole("link", { name: "Offene Posten", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Offene Posten" })).toBeVisible();
  await expect(gruppen(page).first()).toBeVisible();
  const kunde = (await gruppen(page).first().textContent())!.split(/ (?:\d{5} · )?\d+ Posten/)[0]!.trim();

  await page.getByRole("searchbox", { name: "Offene Posten suchen" }).fill(kunde);
  await expect(gruppen(page)).toHaveCount(1);
  await expect(page).toHaveURL(/suche=/);
  await page.getByRole("checkbox", { name: "Zahlungen einblenden" }).check();
  await expect(page).toHaveURL(/zahlungen=ja/);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Offene-Posten-Kunden-\d{4}-\d{2}-\d{2}-.+\.csv$/);
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain(kunde);
  expect(csv).toContain("Nach Fälligkeit");
  const pdf = await page.request.get((await page.getByRole("link", { name: "PDF" }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");

  // Zuklappen per Tastatur lässt nur die Summe des Kunden stehen
  await gruppen(page).focus();
  await page.keyboard.press("Enter");
  await expect(gruppen(page)).toHaveCount(0);
  await expect(tabelle(page).getByRole("button", { expanded: false })).toHaveCount(1);
});

test("Offene Posten: früherer Stand, Lieferanten und Handy", async ({ page }) => {
  await gehe(page, `/auswertungen/offene-posten?stand=${YEAR - 3}-12-31`);
  await expect(page.getByText(`Stand am 31.12.${YEAR - 3}: Zahlungen, Belege und Rechnungen danach zählen nicht.`)).toBeVisible();
  await expect(page.getByText("Keine Rechnung ist offen.")).toBeVisible();

  await page.setViewportSize(HANDY);
  await gehe(page, "/auswertungen/offene-posten");
  await expect(gruppen(page).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.getByRole("link", { name: "Lieferanten", exact: true }).click();
  await expect(page).toHaveURL(/art=lieferanten/);
  await expect(page.getByRole("link", { name: "Lieferanten", exact: true })).toHaveAttribute("aria-current", "page");
});
