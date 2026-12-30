import { expect, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/* Topf anlegen, von Hand bewegen, ändern und löschen, mit den Umsätzen des Grundbestands. Die Beträge prüft toepfe.test.ts. */

test.use({ storageState: SESSION });

test("Töpfe: Vorlage, Stand, Entnahme, freies Geld auf der Übersicht, Löschen", async ({ page }) => {
  await gehe(page, "/bank/toepfe");
  await page.getByRole("button", { name: /^Steuern vom Gewinn/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Satz (%)")).toHaveValue("25");
  await dialog.getByLabel("Satz (%)").fill("");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByLabel("Satz (%)")).toHaveAccessibleDescription(/Satz über 0/);
  await dialog.getByLabel("Satz (%)").fill("30");
  await dialog.getByLabel("Eingänge ab").fill(`${YEAR - 1}-01-01`);
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Speichern" }).click();

  const topf = page.getByRole("region", { name: "Steuern vom Gewinn" });
  await expect(topf.getByText("30 % vom Netto")).toBeVisible();
  await topf.getByRole("button", { name: "Aktionen für Steuern vom Gewinn" }).click();
  await page.getByRole("menuitem", { name: "Geld hineinlegen" }).click();
  await dialog.getByLabel("Betrag (€)").fill("100,00");
  await dialog.getByLabel("Notiz").fill("Startgeld");
  await dialog.getByRole("button", { name: "Hineinlegen" }).click();
  await expect(topf.getByText("Startgeld")).toBeVisible();
  await topf.getByRole("button", { name: "Startgeld rückgängig" }).click();
  await expect(topf.getByText("Startgeld")).toHaveCount(0);

  await gehe(page, "/");
  await page.getByRole("link", { name: "Frei verfügbar" }).click();
  await expect(page).toHaveURL(/\/bank\/toepfe$/);
  await page.setViewportSize(HANDY);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await topf.getByRole("button", { name: "Aktionen für Steuern vom Gewinn" }).click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await dialog.getByRole("button", { name: "Topf löschen" }).click();
  await expect(page.getByRole("button", { name: /^Eigener Topf/ })).toBeVisible();
});
