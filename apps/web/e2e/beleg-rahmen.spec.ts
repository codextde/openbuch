import { expect, type Page, test } from "@playwright/test";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { SESSION } from "./daten.ts";
import { axeVerstoesse, belegLoeschen } from "./einrichtung.ts";
import { LAPTOP } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/** Feld anklicken und in der Vorschau einen Rahmen um den Wert ziehen */

test.use({ storageState: SESSION, viewport: LAPTOP });
test.describe.configure({ mode: "serial" });

const NAME = "rahmen-aus-vorschau.pdf";
const PDF = textPdf([
  [
    "Tischlerei Ahrens GmbH\nRechnungsdatum\nLeistung\nGesamtbetrag\nIBAN DE75 5121 0800 1245 1261 99",
    "\n14. Dezember 2026\n01.12.2026 bis 10.12.2026\n1.601,15 EUR",
  ],
]);
const ziel = { adresse: "" };

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION });
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: NAME, mimeType: "application/pdf", buffer: Buffer.from(PDF) }]);
  await expect(page.getByText(`${NAME}: abgelegt.`)).toBeVisible();
  await page.getByRole("link", { name: new RegExp(NAME) }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  ziel.adresse = new URL(page.url()).pathname;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  if (!ziel.adresse) return;
  const page = await browser.newPage({ storageState: SESSION });
  await page.goto(ziel.adresse);
  await belegLoeschen(page);
  await page.waitForURL((url) => url.pathname !== ziel.adresse);
  await page.close();
});

/** Zieht einen Rahmen um die Wörter von `von` bis `bis`, mit etwas Rand */
async function rahme(page: Page, von: string, bis: string) {
  const wort = (text: string) => page.locator(".pdf-text-word").filter({ hasText: new RegExp(`^${text}\\s*$`) });
  const [a, b] = [(await wort(von).first().boundingBox())!, (await wort(bis).last().boundingBox())!];
  await page.mouse.move(a.x - 3, a.y - 3);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.move(b.x + b.width + 3, b.y + b.height + 3);
  await page.mouse.up();
}

const meldung = (page: Page) => page.locator(".beleg-wort-wahl [role=status]");

test("Das angeklickte Feld ist das Ziel, der Rahmen füllt es, auch mit Beschriftung", async ({ page }) => {
  await gehe(page, ziel.adresse);
  await expect(page.locator(".pdf-text-word").first()).toBeAttached();
  const schalter = page.getByRole("button", { name: "Rahmen ziehen" });
  await expect(schalter).toHaveAttribute("aria-pressed", "false");
  await schalter.click();
  await expect(schalter).toHaveAttribute("aria-pressed", "true");

  await page.getByLabel("Lieferant", { exact: true }).click();
  await expect(page.getByLabel("Wort übernehmen in")).toContainText("Rechnungssteller");
  await page.keyboard.press("Escape");
  await rahme(page, "Tischlerei", "GmbH");
  await expect(meldung(page)).toHaveText("„Tischlerei Ahrens GmbH“ steht in Rechnungssteller.");
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Tischlerei Ahrens GmbH");

  await page.getByRole("textbox", { name: "Belegdatum" }).click();
  await page.keyboard.press("Escape");
  await rahme(page, "Tischlerei", "GmbH");
  await expect(meldung(page)).toContainText("lässt sich in Belegdatum nicht übernehmen");
  await rahme(page, "Rechnungsdatum", "2026");
  await expect(page.getByRole("textbox", { name: "Belegdatum" })).toHaveValue("14.12.2026");

  await page
    .getByRole("textbox", { name: "Betrag Position 1" })
    .or(page.getByLabel(/^(Brutto|Netto|Betrag).* Position 1/))
    .first()
    .click();
  await rahme(page, "Gesamtbetrag", "EUR");
  await expect(meldung(page)).toContainText("steht in Betrag Position 1");
  expect(await axeVerstoesse(page)).toEqual([]);

  // Der Schalter bleibt an, auch nach dem Neuladen
  await page.reload();
  await expect(schalter).toHaveAttribute("aria-pressed", "true");
  await schalter.click();
});

test("Eine eingerahmte IBAN öffnet die Zahlungsangaben, gespeichert wird sie erst dort", async ({ page }) => {
  await gehe(page, ziel.adresse);
  await expect(page.locator(".pdf-text-word").first()).toBeAttached();
  await page.getByRole("button", { name: "Rahmen ziehen" }).click();
  await page.getByLabel("Wort übernehmen in").click();
  await page.getByRole("option", { name: "IBAN", exact: true }).click();
  await rahme(page, "Tischlerei", "GmbH");
  await expect(meldung(page)).toContainText("ist keine gültige IBAN");
  await rahme(page, "IBAN", "99");
  const dialog = page.getByRole("dialog", { name: "Zahlungsangaben" });
  await expect(dialog.getByLabel(/^IBAN des Lieferanten/)).toHaveValue("DE75 5121 0800 1245 1261 99");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Skonto, IBAN oder Abbuchung eintragen" }).click();
  // Leer, weil nichts gespeichert ist; der Text des Belegs steht als Vorschlag da
  await expect(dialog.getByLabel(/^IBAN des Lieferanten/)).toHaveValue("");
  await dialog.getByRole("button", { name: "IBAN DE75 5121 0800 1245 1261 99 übernehmen" }).click();
  await expect(dialog.getByLabel(/^IBAN des Lieferanten/)).toHaveValue("DE75 5121 0800 1245 1261 99");
});
