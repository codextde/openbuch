import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Auswertungen › EÜR mit Vorjahr mit den Buchungen des Grundbestands: derselbe Gewinn wie auf der Seite „Auswertungen“, eine Zeile bis zur
 * Rechnung öffnen, ganze Rechnung, Zeile und Anlage EÜR herunterladen. Beträge und GuV prüft gewinnrechnung.test.ts.
 */

test.use({ storageState: SESSION });

const zeile = (page: Page, name: RegExp) => page.getByRole("table").first().getByRole("row", { name });

test("EÜR mit Vorjahr: Zeile öffnen bis zur Rechnung und herunterladen", async ({ page }) => {
  await gehe(page, `/auswertungen?jahr=${YEAR}`);
  const gewinn = (await page
    .getByRole("table", { name: /^Einnahmen-Überschuss-Rechnung / })
    .getByRole("row", { name: /^(Gewinn|Verlust)/ })
    .getByRole("cell")
    .first()
    .textContent())!;
  await page.getByRole("navigation", { name: "Auswertungen", exact: true }).getByRole("link", { name: "EÜR" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `EÜR ${YEAR}` })).toBeVisible();
  await expect(
    zeile(page, /^(Gewinn|Verlust)/)
      .getByRole("cell")
      .first(),
  ).toHaveText(gewinn);
  await expect(page.getByRole("columnheader", { name: String(YEAR - 1) })).toBeVisible();

  await page.getByRole("link", { name: "Umsatzsteuerpflichtige Betriebseinnahmen (netto)" }).click();
  await expect(page).toHaveURL(/position=einnahmenSteuerpflichtig/);
  const details = page.getByRole("region", { name: /^Umsatzsteuerpflichtige Betriebseinnahmen \(netto\) · / });
  await expect(details.getByRole("link", { name: /^Rechnung / }).first()).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Diese Zeile als CSV" }).click()]);
  expect(await readFile((await download.path())!, "utf8")).toContain("Rechnung ");
  for (const name of ["PDF", "Diese Zeile als PDF", "Zeilen der Anlage EÜR als PDF"]) {
    const pdf = await page.request.get((await page.getByRole("link", { name, exact: true }).getAttribute("href"))!);
    expect([name, pdf.headers()["content-type"]]).toEqual([name, "application/pdf"]);
  }
});

test("EÜR mit Vorjahr: Monat wählen, am Handy ohne Überlauf", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await gehe(page, `/auswertungen/gewinn?jahr=${YEAR}`);
  await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("m3");
  await expect(page.getByRole("heading", { level: 1, name: `EÜR März ${YEAR}` })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await axeVerstoesse(page)).toEqual([]);
});
