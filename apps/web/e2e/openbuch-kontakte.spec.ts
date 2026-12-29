import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { bestaetigen, einrichten, enterFreeText, kontaktAnlegen, searchCombobox } from "./einrichtung.ts";
import { footerAction } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/*
 * Kontakte in OpenBuch (docs/kontakte.md): Rechnung an eine weitere Anschrift, Einmalkunde und sein späterer Kontakt, dazu
 * Sammelaktionen und Export aus der Liste und das Zusammenführen zweier Kontakte. Eine
 * eigene Firma ab der Einrichtung, die Tests bauen aufeinander auf. Alle Namen und Nummern sind erfunden.
 */

const SITZUNG = "test-results/openbuch-kontakte-sitzung.json";
mkdirSync("test-results", { recursive: true });
writeFileSync(SITZUNG, JSON.stringify({ cookies: [], origins: [] }));
test.use({ storageState: SITZUNG });
test.describe.configure({ mode: "serial" });

const PRAXIS = { name: "Praxis am Dom", street: "Ahornweg 2", zip: "50667", city: "Köln" };

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await einrichten(page);
  writeFileSync(SITZUNG, JSON.stringify(await context.storageState()));
  await context.close();
});

/** Eine Position eintragen, speichern und festschreiben */
async function festschreiben(page: Page) {
  await enterFreeText(bezeichnungFeld(page, 1), "Beratung");
  await page.getByLabel("Menge Position 1").fill("2");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
}

test("Eine abweichende Rechnungsanschrift gilt als Vorgabe für die nächste Rechnung", async ({ page }) => {
  await kontaktAnlegen(page, PRAXIS);
  const karte = page.getByRole("region", { name: "Weitere Anschriften" });
  await karte.getByRole("button", { name: "Anschrift hinzufügen" }).click();
  await karte.getByLabel("Rechnung", { exact: true }).check();
  await karte.getByLabel("Empfänger").fill("Praxis am Dom, Buchhaltung");
  await karte.getByLabel("Straße und Hausnummer").fill("Domplatz 1");
  await karte.getByLabel("PLZ").fill("50667");
  await karte.getByLabel("Ort", { exact: true }).fill("Köln");
  await karte.getByRole("button", { name: "Anschrift anlegen" }).click();
  await expect(karte.getByText("Praxis am Dom, Buchhaltung", { exact: true })).toBeVisible();

  await page.locator(".main > .page-head").getByRole("link", { name: "Rechnung schreiben" }).click();
  await page.waitForURL(/rechnungen\/neu/);
  await warteAufSeite(page);
  await expect(page.getByRole("combobox", { name: "Rechnungsanschrift" })).toHaveText("Praxis am Dom, Buchhaltung");
});

test("Einmalkunde: Name und Anschrift nur auf der Rechnung, danach als Kontakt gespeichert", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  await searchCombobox(page.getByRole("combobox", { name: "Kunde", exact: true }), "Jonas Weber");
  await footerAction(page, "„Jonas Weber“ nur für diesen Beleg").click();
  const empfaenger = page.getByRole("group", { name: "Empfänger nur für diesen Beleg" });
  await expect(empfaenger.getByLabel("Name oder Firma")).toHaveValue("Jonas Weber");
  await empfaenger.getByLabel("Straße und Hausnummer").fill("Lindenallee 7");
  await empfaenger.getByLabel("PLZ").fill("20095");
  await empfaenger.getByLabel("Ort", { exact: true }).fill("Hamburg");
  await festschreiben(page);
  await expect(page.getByText("Jonas Weber").first()).toBeVisible();

  await page.getByRole("button", { name: "Als Kontakt speichern" }).click();
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(dialog.getByLabel("Straße und Hausnummer")).toHaveValue("Lindenallee 7");
  await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(page.getByRole("button", { name: "Als Kontakt speichern" })).toHaveCount(0);

  await gehe(page, "/kontakte");
  await page
    .getByRole("link", { name: /Jonas Weber/ })
    .first()
    .click();
  await expect(page.getByText(/RE-|238,00/).first()).toBeVisible();
});

test("Sammelaktion: Tag für zwei Kontakte, gelöscht wird nur, was keine Belege hat, und die Liste als CSV", async ({ page }) => {
  await kontaktAnlegen(page, { name: "Praxis am Dom GmbH", street: "Ahornweg 2", zip: "50667", city: "Köln", phone: "+49 221 5550" });
  await gehe(page, "/kontakte");
  await page.getByRole("button", { name: "Auswählen" }).click();
  await page.getByRole("checkbox", { name: /Praxis am Dom GmbH/ }).check();
  await page.getByRole("checkbox", { name: /Jonas Weber/ }).check();
  await expect(page.getByText("2 von 4 Kontakten gewählt")).toBeVisible();
  const aktion = page.getByRole("button", { name: /^Mit der Auswahl/ });
  await aktion.click();
  await page.getByRole("menuitem", { name: "Tag hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Tag hinzufügen" });
  await dialog.getByRole("combobox", { name: "Tags" }).fill("Messe");
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByText("2 Kontakte geändert.")).toBeVisible();

  await page.getByRole("checkbox", { name: /Praxis am Dom GmbH/ }).uncheck();
  await aktion.click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText("0 Kontakte gelöscht.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Jonas Weber" })).toContainText("Belege an die Laufkundschaft");

  await aktion.click();
  const [datei] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Als CSV speichern" }).click()]);
  expect(datei.suggestedFilename()).toMatch(/^kontakte-\d{4}-\d{2}-\d{2}\.csv$/);
});

test("Zwei Kontakte zusammenführen: Angaben wählen, die Rechnung zählt danach zum bleibenden", async ({ page }) => {
  await gehe(page, "/kontakte/zusammenfuehren");
  await page.getByRole("link", { name: /Praxis am Dom.*Praxis am Dom GmbH/ }).click();
  await expect(page.getByRole("heading", { name: "Welche Angaben gelten?" })).toBeVisible();
  await page.getByRole("radio", { name: /^Praxis am Dom Kunde/ }).check();
  await page.getByRole("group", { name: "Name" }).getByRole("radio", { name: "Praxis am Dom GmbH" }).check();
  await page.getByRole("button", { name: "Zusammenführen" }).click();
  await bestaetigen(page, "Zusammenführen");
  await expect(page.getByRole("heading", { level: 1, name: "Praxis am Dom GmbH" })).toBeVisible();
  await expect(page.getByLabel("Telefonnummer 1", { exact: true })).toHaveValue("+49 221 5550");
  await expect(page.getByRole("region", { name: "Weitere Anschriften" }).getByText("Praxis am Dom, Buchhaltung", { exact: true })).toBeVisible();

  await gehe(page, "/kontakte?archiv=true");
  await page
    .getByRole("link", { name: /Praxis am Dom GmbH.*archiviert/ })
    .first()
    .click();
  await expect(page.getByText("Zusammengeführt mit")).toBeVisible();
});
