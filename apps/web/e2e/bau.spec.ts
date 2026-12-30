import { expect, type Page, test } from "@playwright/test";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { bestaetigen, durchlaufSeite, einrichten, kontaktAnlegen, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/*
 * Ein Auftrag am Bau, eigener Durchlauf mit leerer Datenbank: Freistellungsbescheinigung hinterlegen, Auftragsbestätigung, Abschlag,
 * Schlussrechnung mit Sicherheitseinbehalt, Einbehalt fällig stellen. Beträge, Steuer und Buchungen prüfen die Tests unter
 * server/modules/rechnungen/openbuch.
 */

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
const seiten: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  await kontaktAnlegen(page, { name: "Hochbau Nord GmbH", street: "Baustraße 1", zip: "20095", city: "Hamburg" });
});

test.afterAll(async () => {
  await page.context().close();
});

const festschreiben = async () => {
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  seiten.push(new URL(page.url()).pathname);
};

test("Freistellungsbescheinigung hinterlegen", async () => {
  await gehe(page, "/einstellungen?bereich=rechnungen");
  const karte = page.getByRole("region", { name: "Freistellungsbescheinigung für Bauleistungen" });
  await karte.getByRole("button", { name: "Bescheinigung hinterlegen" }).click();
  const dialog = page.getByRole("dialog", { name: "Freistellungsbescheinigung hinterlegen" });
  await dialog.getByRole("button", { name: "Hinterlegen" }).click();
  await expect(dialog.getByText("Wähle die PDF-Datei der Bescheinigung.")).toBeVisible();
  const jahr = new Date().getFullYear();
  await dialog.locator("input[type=file]").setInputFiles([{ name: "freistellung.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") }]);
  await dialog.getByLabel("Nummer", { exact: true }).fill("198/113/10010-7");
  await dialog.getByLabel("Ausgestellt vom").fill("Finanzamt Regensburg");
  await dialog.getByLabel("Gültig ab").fill(`${jahr - 1}-01-01`);
  await dialog.getByLabel("Gültig bis").fill(`${jahr + 2}-12-31`);
  await dialog.getByRole("button", { name: "Hinterlegen" }).click();
  await expect(karte.getByText("Die Bescheinigung ist hinterlegt.")).toBeVisible();
  await expect(karte.getByText("Nummer 198/113/10010-7")).toBeVisible();
  await ohneAxeVerstoesse(page, ["/einstellungen?bereich=rechnungen"]);
});

test("Auftragsbestätigung, Abschlag und Schlussrechnung mit Einbehalt", async () => {
  await gehe(page, "/auftragsbestaetigungen/neu");
  await kundeWaehlen(page, "Hochbau Nord GmbH · Hamburg");
  await bezeichnungFeld(page, 1).fill("Trockenbauarbeiten");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("10.000,00");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/auftragsbestaetigungen\?suche=/);
  await page.getByRole("link", { name: /^AB-/ }).first().click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  const bestaetigung = new URL(page.url()).pathname;
  seiten.push(bestaetigung);

  const rechnungen = page.getByRole("region", { name: "Rechnungen", exact: true });
  await rechnungen.getByRole("button", { name: "Weitere Arten der Rechnung" }).click();
  await page.getByRole("menuitem", { name: "Abschlagsrechnung" }).click();
  await rechnungen.getByLabel("Höhe des Abschlags").fill("30 %");
  await rechnungen.getByRole("button", { name: "Abschlagsrechnung erstellen" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await festschreiben();
  await expect(page.getByText("3.570,00 €").first()).toBeVisible();

  await gehe(page, bestaetigung);
  await rechnungen.getByRole("button", { name: "Schlussrechnung erstellen" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const zahlung = await editorAbschnittOeffnen(page, "Zahlung");
  await expect(zahlung.getByRole("checkbox", { name: "Freistellungsbescheinigung beilegen (Bau)" })).toBeChecked();
  await zahlung.getByRole("checkbox", { name: "Sicherheitseinbehalt (Bau)" }).check();
  await expect(zahlung.getByLabel("Höhe", { exact: true })).toHaveValue("5 %");
  await expect(zahlung.getByText("Einbehalten: 595,00 €.")).toBeVisible();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await festschreiben();

  const einbehalt = page.getByRole("region", { name: "Sicherheitseinbehalt" });
  await expect(einbehalt.getByText("7.735,00 €")).toBeVisible();
  await einbehalt.getByRole("button", { name: "Jetzt fällig stellen" }).click();
  await bestaetigen(page, "Fällig stellen");
  await expect(einbehalt.getByText(/vorzeitig fällig gestellt/)).toBeVisible();
  await einbehalt.getByRole("button", { name: "Zurücknehmen" }).click();
  await expect(einbehalt.getByRole("button", { name: "Jetzt fällig stellen" })).toBeVisible();
  await expect(page.getByText("freistellung.pdf").first()).toBeVisible();
  await ohneAxeVerstoesse(page, seiten);
});

test("ohne Fehler im Browser", () => {
  expect(pageErrors).toEqual([]);
});
