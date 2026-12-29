import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Weitere Ansichten der BWA mit den Buchungen des Grundbestands: Wechsel über die Knöpfe, Jahresübersicht mit Sprung zu den Buchungen,
 * Export, Leistung und Zahlung. Die Beträge prüft bwa-ansichten.test.ts mit eigenen Daten.
 */

test.use({ storageState: SESSION });

const ansichten = (page: Page) => page.getByRole("navigation", { name: "Ansicht der BWA" });
const zeile = (page: Page, name: string) =>
  page
    .getByRole("table")
    .first()
    .getByRole("row", { name: new RegExp(`^${name}`) });

test("BWA: Jahresübersicht öffnen, zu den Buchungen eines Monats springen und herunterladen", async ({ page }) => {
  await gehe(page, `/auswertungen/bwa?jahr=${YEAR}&zeitraum=jahr`);
  const summe = (await zeile(page, "Summe der Erlöse").getByRole("cell").first().textContent())!;
  await ansichten(page).getByRole("link", { name: "Jahresübersicht" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Jahresübersicht" })).toBeVisible();
  await expect(ansichten(page).getByRole("link", { name: "Jahresübersicht" })).toHaveAttribute("aria-current", "page");
  await expect(zeile(page, "Summe der Erlöse").getByRole("cell").last()).toHaveText(summe);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^BWA-Jahresübersicht-.+\.csv$/);
  expect(await readFile((await download.path())!, "utf8")).toContain("Summe der Erlöse");
  const pdf = await page.request.get((await page.getByRole("link", { name: "PDF" }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");

  await zeile(page, "Erlöse aus betrieblicher Tätigkeit").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/auswertungen\/bwa\?.*zeile=erloese/);
  await expect(page.getByRole("heading", { level: 2, name: /^Erlöse aus betrieblicher Tätigkeit · / })).toBeVisible();
});

test("BWA: Leistung und Zahlung endet beim Ergebnis der BWA, am Handy ohne Überlauf", async ({ page }) => {
  await gehe(page, `/auswertungen/bwa?jahr=${YEAR}&zeitraum=jahr`);
  const ergebnis = (await zeile(page, "Gewinn laut EÜR").getByRole("cell").first().textContent())!;
  await page.setViewportSize(HANDY);
  await ansichten(page).getByRole("link", { name: "Leistung und Zahlung" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Leistung und Zahlung" })).toBeVisible();
  await expect(zeile(page, "Gewinn laut EÜR").getByRole("cell").first()).toHaveText(ergebnis);
  await expect(page.getByRole("table", { name: "Umsatzsteuer aus Verkäufen" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await axeVerstoesse(page)).toEqual([]);
});
