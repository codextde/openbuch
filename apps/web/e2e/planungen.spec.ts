import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { pickOption } from "./pick-option.ts";
import { planSperre } from "./plan-sperre.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/*
 * Auswertungen › Planung von Hand: leer beginnen, Beträge und Positionen eintragen, den Plan kopieren, den anderen aktiv setzen und
 * herunterladen. Den Vorschlag prüft planung.spec.ts, gerechnet wird in packages/core/src/bwa-plan-bearbeiten.test.ts.
 */

test.use({ storageState: SESSION });
planSperre(test, "allein");

const JAHR = YEAR + 1;
const tabelle = (page: Page, name: string) => page.getByRole("table", { name: `${name} ${JAHR}`, exact: true });
const meldung = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

async function loeschen(page: Page) {
  await page.getByRole("button", { name: "Plan löschen" }).click();
  await mitServerAufrufen(page, () => page.getByRole("dialog").getByRole("button", { name: "Plan löschen" }).click());
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("Planung von Hand: leer beginnen, Jahresbetrag verteilen, eigene Position, Kopie aktiv setzen, Datei", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Leer beginnen" }).click());
  await expect(meldung(page, `Plan ${JAHR} angelegt.`)).toBeVisible();
  await expect(page.getByText("Leer begonnen.")).toBeVisible();

  await tabelle(page, "Plan").getByRole("link", { name: "Raumkosten" }).click();
  const details = page.getByRole("region", { name: `Raumkosten · ${JAHR}` });
  await expect(details).toContainText("Hier ist noch nichts geplant.");
  await details.getByRole("button", { name: "Beträge ändern" }).click();
  const werte = page.getByRole("dialog", { name: "Raumkosten ändern" });
  await werte.getByLabel("Gleichmäßig füllen").fill("12.000");
  await werte.getByRole("button", { name: "Eintragen" }).click();
  await expect(werte.getByLabel("März")).toHaveValue("1.000,00");
  await werte.getByLabel("März").fill("abc");
  await werte.getByRole("button", { name: "Speichern" }).click();
  await expect(werte.getByLabel("März")).toBeFocused();
  await werte.getByLabel("März").fill("2.500");
  await expect(werte).toContainText("Zusammen 13.500,00 €");
  await werte.getByRole("button", { name: "Speichern" }).click();
  await expect(werte).toHaveCount(0);
  await expect(tabelle(page, "Plan").getByRole("row", { name: /^Raumkosten/ })).toContainText("13.500,00 €");

  await details.getByRole("button", { name: "Position hinzufügen" }).click();
  const position = page.getByRole("dialog", { name: "Position hinzufügen" });
  await pickOption(position.getByRole("combobox", { name: "Kostenart" }), "Umsatzerlöse");
  await position.getByLabel("Konto oder Bezeichnung").fill("Wartung Nordwerk");
  await position.getByLabel("Gleichmäßig füllen").fill("500");
  await pickOption(position.getByRole("combobox", { name: "Betrag gilt" }), "je Monat");
  await pickOption(position.getByRole("combobox", { name: "Ab", exact: true }), "Juli");
  await position.getByRole("button", { name: "Eintragen" }).click();
  await position.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(position).toHaveCount(0);
  await expect(meldung(page, "Wartung Nordwerk gespeichert.")).toBeVisible();

  const menu = page.getByRole("button", { name: "Weitere Aktionen zum Plan" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Kopieren" }).click();
  const kopie = page.getByRole("dialog", { name: "„Plan“ kopieren" });
  await kopie.getByLabel("Veränderung in %").fill("-10");
  await kopie.getByLabel("Name").fill("Vorsichtig");
  await kopie.getByRole("button", { name: "Kopieren" }).click();
  await expect(tabelle(page, "Vorsichtig").getByRole("row", { name: /^Raumkosten/ })).toContainText("12.150,00 €");
  await expect(page.getByText(`Kopie von „Plan“ ${JAHR}, Veränderung −10 %.`)).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(new RegExp(`^Planung-${JAHR}-Vorsichtig-.+\\.csv$`));
  expect(await readFile((await download.path())!, "utf8")).toContain("Wartung Nordwerk;");

  await menu.click();
  await page.getByRole("menuitem", { name: /^Aktiv setzen/ }).click();
  await expect(page.getByRole("combobox", { name: "Plan wählen" })).toContainText("Vorsichtig · aktiv");
  await expect(page.getByRole("button", { name: "Plan löschen" })).toHaveCount(0);

  await page.setViewportSize(HANDY);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await axeVerstoesse(page)).toEqual([]);

  await pickOption(page.getByRole("combobox", { name: "Plan wählen" }), "Plan");
  await expect(tabelle(page, "Plan")).toBeVisible();
  await loeschen(page);
  await expect(page.getByRole("combobox", { name: "Plan wählen" })).toHaveCount(0);
  await loeschen(page);
  await expect(page.getByRole("button", { name: "Leer beginnen" })).toBeVisible();
});

test("Planung: Veränderung je Kostenart eintragen und zurücksetzen", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  await page.getByText("Veränderung je Kostenart", { exact: true }).first().click();
  const feld = page.getByRole("textbox", { name: /^Veränderung .+ in %$/ }).first();
  await feld.fill("12,5");
  await mitServerAufrufen(page, () => feld.press("Enter"));
  await expect(page).toHaveURL(/raten=/);
  await expect(feld).toHaveValue("12,5");
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Zurücksetzen" }).click());
  await expect(feld).toHaveValue("");
});
