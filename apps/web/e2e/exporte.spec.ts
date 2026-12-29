import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Seite „Exporte“ mit den Daten des Grundbestands: ein Zeitraum für alle Downloads, Dateien laden, Hinweis statt leerer Datei. Was in den
 * Dateien steht, prüft server/modules/archiv/zeitraum.test.ts.
 */

test.use({ storageState: SESSION });

const karte = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function laden(page: Page, name: string, knopf: RegExp) {
  const element = karte(page, name)
    .getByRole("button", { name: knopf })
    .or(karte(page, name).getByRole("link", { name: knopf }));
  const [download] = await Promise.all([page.waitForEvent("download"), element.click()]);
  return { name: download.suggestedFilename(), inhalt: await readFile((await download.path())!) };
}

test("Exporte: vom Jahr zum Quartal, Listen, Bankumsätze, Kontenblätter und Prüfungsdaten herunterladen", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=export");
  await page.getByRole("link", { name: "Exporte öffnen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Exporte / })).toBeVisible();
  await gehe(page, `/exporte?jahr=${YEAR}&zeitraum=jahr`);

  const liste = await laden(page, "Rechnungen und Belege", /^Rechnungen \(CSV\)/);
  expect(liste.name).toMatch(new RegExp(`^Rechnungsliste-${YEAR}-.*\\.csv$`));
  expect(liste.inhalt.toString("utf8").split("\r\n").length).toBeGreaterThan(2);
  expect((await laden(page, "Bankumsätze", /^Bankumsätze/)).inhalt.subarray(0, 2).toString()).toBe("PK");
  expect((await laden(page, "Konten", /^Kontenblätter/)).inhalt.toString("utf8")).toContain(";Eröffnung;");
  const pruefung = await laden(page, "Betriebsprüfung", /^Prüfungsdaten/);
  expect(pruefung.inhalt.includes("anlagen/anlagenverzeichnis.csv")).toBe(true);
  expect(pruefung.inhalt.includes("gdpdu-01-03-2019.dtd")).toBe(true);

  await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("q1");
  await expect(page.getByRole("heading", { level: 1, name: `Exporte 1. Quartal ${YEAR}` })).toBeVisible();
  await expect(karte(page, "Betriebsprüfung").getByRole("checkbox", { name: "Anlagenverzeichnis" })).toBeDisabled();
});

test("Exporte: freie Tage, am Handy ohne Überlauf, ein leerer Zeitraum sagt es", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await gehe(page, "/exporte");
  await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("frei");
  const felder = page.getByRole("form", { name: "Freier Zeitraum" });
  await felder.getByLabel("Von").fill("2001-01-01");
  await felder.getByLabel("Bis").fill("2001-01-31");
  await felder.getByRole("button", { name: "Anzeigen" }).click();
  await expect(page).toHaveURL(/von=2001-01-01/);
  await expect(karte(page, "DATEV").getByRole("button")).toHaveCount(0);
  await karte(page, "Bankumsätze").getByRole("button").click();
  await expect(karte(page, "Bankumsätze").getByRole("status").or(karte(page, "Bankumsätze").getByRole("alert"))).toContainText("keine Bankumsätze");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
