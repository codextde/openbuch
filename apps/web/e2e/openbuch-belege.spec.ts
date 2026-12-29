import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { receiptJpeg } from "./belegbild.ts";
import { bruttoFeld } from "./beleg-positionen.ts";
import { currentDay, day, SESSION } from "./daten.ts";
import { axeVerstoesse, belegLoeschen, belegMenue, bestaetigen } from "./einrichtung.ts";
import { kopfAktion } from "./dauerbeleg.ts";
import { waehleKategorie } from "./kategorie.ts";
import { HANDY, LAPTOP } from "./kopfzeile.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";

/** Was OpenBuch bei den Belegen ergänzt. Jeder Test räumt auf: Die übrigen Specs zählen die Belege des Grundbestands */

test.use({ storageState: SESSION, viewport: LAPTOP });

const BELEG = /\/belege\/[0-9a-f-]{36}$/;
const datei = (page: Page) => page.getByRole("region", { name: "Dateien" });

/** `link`: wie der Beleg in der Liste heißt; eine E-Rechnung nennt gleich ihren Lieferanten */
async function ablegen(page: Page, name: string, mimeType: string, buffer: Buffer, link = name): Promise<void> {
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name, mimeType, buffer }]);
  await expect(page.getByText(`${name}: abgelegt.`)).toBeVisible();
  await page.getByRole("link", { name: new RegExp(link.replaceAll(".", "\\.")) }).click();
  await page.waitForURL(BELEG);
  await warteAufSeite(page);
}

async function weg(page: Page): Promise<void> {
  // Danach öffnet sich der nächste offene Beleg oder die Liste
  const hier = new URL(page.url()).pathname;
  await belegLoeschen(page);
  await page.waitForURL((url) => url.pathname !== hier);
}

test("Zweite Datei anhängen, Seiten ordnen, drehen und weglassen; das Original bleibt", async ({ page, browser }) => {
  await ablegen(page, "seiten-e2e.pdf", "application/pdf", Buffer.from(textPdf(["Kontor Nord GmbH\nRechnung KN-1", "Werbung"])));
  await page
    .getByLabel("Weitere Dateien für diesen Beleg")
    .setInputFiles([{ name: "lieferschein-e2e.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Kontor Nord GmbH") }]);
  await expect(page.getByText("Datei angehängt.")).toBeVisible();
  await expect(datei(page).getByRole("link", { name: /lieferschein-e2e\.jpg/ })).toBeVisible();

  await belegMenue(page, "Seiten bearbeiten");
  await page.waitForURL(/\/seiten$/);
  await warteAufSeite(page);
  const seiten = page.getByRole("region", { name: "Beleg 1" }).getByRole("listitem");
  await expect(seiten).toHaveCount(3);
  expect(await axeVerstoesse(page), "Seiten am Desktop").toEqual([]);
  await page.setViewportSize(HANDY);
  expect(await axeVerstoesse(page), "Seiten am Handy").toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize(LAPTOP);

  // Mit der Tastatur: Der Fokus bleibt beim Schieben auf dem Knopf derselben Seite
  const nachVorn = page.getByRole("button", { name: "lieferschein-e2e.jpg nach vorn", exact: true });
  await nachVorn.focus();
  await page.keyboard.press("Enter");
  await expect(seiten.nth(1)).toContainText("lieferschein-e2e.jpg");
  await expect(nachVorn).toBeFocused();
  await page.getByRole("button", { name: "lieferschein-e2e.jpg drehen", exact: true }).click();
  await page.getByRole("button", { name: "Seite 2 von seiten-e2e.pdf weglassen", exact: true }).click();
  await expect(seiten).toHaveCount(2);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Eine Seite fehlt dann im Beleg.");
  await bestaetigen(page, "Speichern");
  await page.waitForURL(BELEG);
  await expect(datei(page).getByText("Original, aus dem dieser Beleg zusammengestellt ist")).toHaveCount(2);
  await weg(page);
});

test("Skonto von Hand eintragen, daraus einen Dauerbeleg ohne Dokument anlegen", async ({ page }) => {
  await ablegen(page, "skonto-e2e.pdf", "application/pdf", Buffer.from(textPdf(["Papierhaus Nord"])));
  await page.getByLabel("Lieferant", { exact: true }).fill("Papierhaus Nord GmbH");
  await page.getByLabel("Belegdatum").fill(currentDay());
  await waehleKategorie(page.getByLabel("Kategorie"), "buero");
  await bruttoFeld(page).fill("119,00");
  await mitServerAufrufen(page, () => page.locator(".page-head").getByRole("button", { name: "Speichern", exact: true }).click());

  await page.getByRole("button", { name: "Skonto eintragen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Skonto" });
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog.getByText("Trag den Satz ein, etwa 2.")).toBeVisible();
  await dialog.getByLabel("Skonto in %").fill("2");
  await expect(dialog.getByText(/Das sind 2,38\s€\./)).toBeVisible();
  await dialog.getByRole("button", { name: "14 Tage", exact: true }).click();
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/2 % Skonto bis \d\d\.\d\d\.\d{4}, 2,38\s€/)).toBeVisible();

  const beleg = new URL(page.url()).pathname;
  await belegMenue(page, "Dauerbeleg daraus anlegen");
  await page.waitForURL(/\/dauerbelege\/neu\?beleg=/);
  await warteAufSeite(page);
  await expect(page.getByRole("combobox", { name: "Lieferant", exact: true })).toHaveValue("Papierhaus Nord GmbH");
  await pickOption(page.getByRole("combobox", { name: "Dokument", exact: true }), "Später ergänzen");
  await page.getByRole("button", { name: "Als Entwurf speichern" }).filter({ visible: true }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(page.locator(".page-head")).toContainText("Entwurf");
  expect(await axeVerstoesse(page), "Entwurf eines Dauerbelegs").toEqual([]);
  await kopfAktion(page, "Vorlage löschen");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /löschen/i })
    .click();
  await page.waitForURL(/\/dauerbelege$/);
  await gehe(page, beleg);
  await weg(page);
});

test("E-Rechnung mit falscher Summe: Befund, amtliche Regeln und Bitte um Korrektur", async ({ page }) => {
  const vorlage = readFileSync(join(import.meta.dirname, "../../../packages/dokumente/test-fixtures/e-rechnung/rechnung-19-xr-cii.xml"), "utf8");
  const xml = vorlage
    .replace(/(<ram:GrandTotalAmount[^>]*>)[^<]+/, "$11.00")
    .replace("<ram:DefinedTradeContact>", "<ram:DefinedTradeContact><ram:DepartmentName></ram:DepartmentName>");
  await ablegen(page, "falsche-summe-e2e.xml", "application/xml", Buffer.from(xml), "Erika Mustermann");
  const pruefung = page.getByRole("region", { name: "Prüfung der E-Rechnung" });
  await expect(pruefung).toContainText("2 Fehler");
  await expect(pruefung).toContainText("BR-CO-15");
  await expect(pruefung.getByText("auch mit den amtlichen Regeln von CEN und KoSIT")).toBeVisible({ timeout: 40_000 });
  expect(await axeVerstoesse(page), "Beleg mit Befunden").toEqual([]);
  await pruefung.getByText("Amtliche Regeln", { exact: true }).click();
  await expect(pruefung.getByText("Document MUST not contain empty elements.")).toBeVisible();
  await pruefung.getByRole("button", { name: "Korrektur anfordern" }).click();
  const dialog = page.getByRole("dialog", { name: "Korrektur anfordern" });
  // Im Grundbestand gibt es keinen E-Mail-Zugang
  await expect(dialog).toContainText("Für den Versand fehlt noch der E-Mail-Zugang");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await weg(page);
});

test("Eigenbeleg als Entwurf anlegen; mehrere Belege auf einmal löschen", async ({ page }) => {
  await gehe(page, "/belege/ohne-datei");
  await waehleKategorie(page.getByLabel("Kategorie"), "buero");
  await page.getByLabel("Datum der Ausgabe").fill(day(-3));
  await page.getByLabel("Betrag", { exact: true }).fill("4,50");
  await page.getByLabel("Empfänger").fill("Schreibwaren Eigenbeleg");
  await page.getByLabel("Wofür").fill("Briefumschläge");
  await page.getByLabel("Warum es keine Rechnung gibt").fill("Quittung verloren");
  await page.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await page.waitForURL(BELEG);
  await warteAufSeite(page);
  await expect(page.getByRole("combobox", { name: "Lieferant", exact: true })).toHaveValue("Schreibwaren Eigenbeleg");
  await gehe(page, "/belege");
  await page.getByRole("checkbox", { name: /Schreibwaren Eigenbeleg/ }).check();
  const leiste = page.getByRole("region", { name: "Ausgewählte Belege" });
  await expect(leiste).toContainText("1 ausgewählt");
  expect(await axeVerstoesse(page), "Sammelleiste").toEqual([]);
  await leiste.getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText("1 Beleg gelöscht.")).toBeVisible();
});
