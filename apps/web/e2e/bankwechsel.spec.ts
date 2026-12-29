import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/* Einzahlen per GiroCode, Bank wechseln, Partner abhaken und zurück. Die Regeln prüfen bankwechsel.test.ts und zahlungspartner.test.ts. */

test.use({ storageState: SESSION });

test("Konto: Einzahlen per GiroCode, neue IBAN, Zahlungspartner, Wechsel zurücknehmen, Gesamtstand", async ({ page }) => {
  await gehe(page, "/bank");
  await page.getByRole("navigation", { name: "Konten" }).getByRole("link").filter({ hasNotText: "Alle Konten" }).first().click();
  await page.getByRole("button", { name: /^Aktionen für (?!alle)/ }).click();
  await page.getByRole("menuitem", { name: "IBAN und Einzahlen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Code zeigen" }).click();
  await expect(dialog.getByLabel("Betrag (€)")).toHaveAccessibleDescription(/über 0/);
  await dialog.getByLabel("Betrag (€)").fill("250");
  await dialog.getByRole("button", { name: "Code zeigen" }).click();
  await expect(dialog.getByRole("img", { name: /GiroCode über 250,00/ })).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("link", { name: "Bank wechseln" }).click();

  await expect(page.getByRole("heading", { name: "Neue IBAN eintragen" })).toBeVisible();
  await page.getByLabel("Neue IBAN").fill("DE00");
  await page.getByRole("button", { name: "IBAN ändern" }).click();
  await expect(page.getByLabel("Neue IBAN")).toHaveAccessibleDescription(/Prüfziffer/);
  await page.getByLabel("Neue IBAN").fill("DE75 5121 0800 1245 1261 99");
  await page.getByRole("button", { name: "IBAN ändern" }).click();
  await expect(page.getByRole("heading", { name: "Neue IBAN gilt" })).toBeVisible();

  const haken = page.getByRole("checkbox", { name: /hat die neue IBAN$/ }).first();
  await haken.click();
  await expect(haken).toBeChecked();
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.setViewportSize(HANDY);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("button", { name: "Wechsel zurücknehmen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Zurücknehmen" }).click();
  await expect(page.getByRole("heading", { name: "Neue IBAN eintragen" })).toBeVisible();
});

test("Datei importieren: Vorlage laden, fehlerhafte Zeile mit Grund als CSV zurück", async ({ page }) => {
  await gehe(page, "/bank?konto=alle");
  await page.getByRole("button", { name: "Aktionen für alle Konten" }).click();
  await page.getByRole("menuitem", { name: "Gesamtstand" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox").first()).toBeChecked();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();

  await gehe(page, "/bank?konto=alle&neu=1");
  const [vorlage] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Bankkonto" }).click()]);
  const text = readFileSync(await vorlage.path(), "utf8").replace("05.01.2026;05.01.2026", "31.02.2026;05.01.2026");
  const [wahl] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Weiter" }).click()]);
  await wahl.setFiles({ name: "meine-bank.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Spalten zuordnen" }).click();
  const [fehler] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Fehlerhafte Zeilen als CSV" }).click()]);
  expect(fehler.suggestedFilename()).toBe("meine-bank-Fehler.csv");
  const zeilen = readFileSync(await fehler.path(), "utf8")
    .trimEnd()
    .split("\r\n");
  expect(zeilen).toHaveLength(2);
  expect(zeilen[1]).toMatch(/^31\.02\.2026;.*31\.02\.2026/);
});
