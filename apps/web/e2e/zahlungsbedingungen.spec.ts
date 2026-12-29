import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { bestaetigen, editorMenue, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Zahlungsbedingung mit eigenem Satz anlegen, in einer Rechnung wählen, dazu Titel und Name des Datums. Ein anderes Zahlungsziel löst
 * die Bedingung. Am Ende sind Entwurf und Bedingung weg. Die Regeln prüft server/modules/rechnungen/belegangaben.test.ts
 */

test.use({ storageState: SESSION });

test("Zahlungsbedingung, Titel und Datumsart in einer Rechnung", async ({ page }) => {
  const einstellungen = "/einstellungen?bereich=rechnungen";
  await gehe(page, einstellungen);
  await page.getByRole("button", { name: "Neue Zahlungsbedingung" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Zahlungsbedingung" });
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  await dialog.getByLabel("Name", { exact: true }).fill("Probe 21 Tage");
  await dialog.getByLabel("Zahlungsziel in Tagen", { exact: true }).fill("21");
  await dialog.getByRole("textbox", { name: "Eigener Satz (Deutsch)" }).fill("Zahlbar in drei Wochen, spätestens am {faellig}.");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
  const karte = page.getByRole("region", { name: "Zahlungsbedingungen" });
  await expect(karte.getByRole("button", { name: "Probe 21 Tage", exact: true })).toBeVisible();

  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await bezeichnungFeld(page, 1).fill("Gutachten");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro").fill("400,00");
  const zahlung = await editorAbschnittOeffnen(page, "Zahlung");
  await zahlung.getByRole("combobox", { name: "Zahlungsbedingung" }).click();
  await page.getByRole("option", { name: /Probe 21 Tage/ }).click();
  await expect(zahlung.getByLabel("Zahlungsziel in Tagen", { exact: true })).toHaveValue("21");
  await zahlung.getByRole("checkbox", { name: "GiroCode für die Banking-App" }).uncheck();
  const art = await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await art.getByLabel("Titel (optional)").fill("Gutschrift");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(art.getByText("Eine Rechnung darf nicht Gutschrift heißen")).toBeVisible();
  await art.getByLabel("Titel (optional)").fill("Honorarnote");
  await expect(art.getByText("Darunter steht zusätzlich „Rechnung“")).toBeVisible();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  const entwurf = new URL(page.url()).pathname;

  // Gespeichert steht alles wieder da; ein eigenes Zahlungsziel löst die Bedingung
  await gehe(page, entwurf);
  await warteAufHydrierung(page);
  const wieder = await editorAbschnittOeffnen(page, "Zahlung");
  await expect(wieder.getByRole("combobox", { name: "Zahlungsbedingung" })).toContainText("Probe 21 Tage");
  await expect(wieder.getByRole("checkbox", { name: "GiroCode für die Banking-App" })).not.toBeChecked();
  await expect((await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache")).getByLabel("Titel (optional)")).toHaveValue("Honorarnote");
  await wieder.getByLabel("Zahlungsziel in Tagen", { exact: true }).fill("10");
  await expect(wieder.getByRole("combobox", { name: "Zahlungsbedingung" })).toContainText("Eigene Angaben");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();

  await ohneAxeVerstoesse(page, [entwurf, einstellungen]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, entwurf);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  await gehe(page, einstellungen);
  await karte
    .getByRole("button", { name: /Probe 21 Tage/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Archivieren" }).click();
  await expect(karte.locator("summary", { hasText: "Archiviert" })).toBeVisible();
});
