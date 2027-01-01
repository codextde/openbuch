import { expect, test } from "@playwright/test";
import { USER } from "./daten.ts";
import { durchlaufSeite, SETUP_CODE } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Die Einrichtung zeigt immer, was jetzt gespeichert ist: nach „Später“ und den Firmendaten aus den Einstellungen im selben
 * Fenster, und ein zweiter Tab überschreibt nichts, was inzwischen gespeichert wurde.
 */
test("Einrichtung erst übersprungen, dann erneut geöffnet: Firmendaten bleiben, ein alter Tab speichert nicht", async ({ browser }) => {
  const { page, pageErrors } = await durchlaufSeite(browser);
  await gehe(page, "/");
  await page.getByLabel("Einrichtungscode").fill(SETUP_CODE);
  await page.getByLabel("Name").fill(USER.name);
  await page.getByLabel("E-Mail").fill(USER.email);
  await page.getByLabel(/Passwort/).fill(USER.password);
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL("**/einrichtung");
  const alterTab = await page.context().newPage();
  await gehe(alterTab, "/einrichtung");
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL((url) => url.pathname === "/");

  // Ohne Neuladen in die Einstellungen, damit der Router die Einrichtung noch im Zwischenspeicher hat
  await page.locator("#hauptmenue .nav-variante-voll").getByRole("link", { name: "Einstellungen", exact: true }).click();
  await page.getByRole("link", { name: /^Firma Anschrift/ }).click();
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Name", { exact: true }).fill("Weber GmbH");
  await firma.getByLabel("IBAN").fill("DE89370400440532013000");
  await firma.getByRole("button", { name: "Speichern" }).first().click();
  await expect(page.getByText("Gespeichert").first()).toBeVisible();
  await page.getByRole("link", { name: /^Bereiche Menüpunkte/ }).click();
  // Klick ohne Zeiger darüber: Nichts lädt vor
  await page.getByRole("link", { name: "Fragen erneut durchgehen" }).dispatchEvent("click");
  await page.waitForURL("**/einrichtung");
  await expect(page.getByText("Schritt 1 von 2")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dein Unternehmen" })).toBeVisible();

  await alterTab.getByLabel("Name der Firma").fill("Alter Stand");
  for (let i = 0; i < 2; i++) await alterTab.getByRole("button", { name: "Weiter" }).click();
  await alterTab.getByRole("button", { name: "Fertig" }).click();
  await expect(alterTab.getByRole("alert")).toContainText("Die Angaben wurden zwischenzeitlich geändert");
  await alterTab.close({ runBeforeUnload: false });

  await gehe(page, "/einstellungen?bereich=firma");
  await expect(firma.getByLabel("Name", { exact: true })).toHaveValue("Weber GmbH");
  await expect(firma.getByLabel("IBAN")).toHaveValue("DE89 3704 0044 0532 0130 00");
  expect(pageErrors).toEqual([]);
  await page.context().close();
});
