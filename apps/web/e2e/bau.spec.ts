import { expect, type Page, test } from "@playwright/test";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten, kontaktAnlegen, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { pickOption } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufSeite } from "./warten.ts";
import { zahlungErfassen } from "./zahlung-erfassen.ts";

/*
 * Ein Auftrag am Bau, eigener Durchlauf mit leerer Datenbank: Freistellungsbescheinigung hinterlegen, Auftragsbestätigung, Abschlag,
 * Schlussrechnung mit Sicherheitseinbehalt, Einbehalt fällig stellen, dazu freie Korrektur, Verrechnung, Bauabzugsteuer, Kopie und
 * Archiv. Beträge, Steuer und Buchungen prüfen die Tests unter server/modules/rechnungen/openbuch.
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

  const abschlag = new URL(page.url()).pathname;
  await gehe(page, bestaetigung);
  await expect(rechnungen.getByRole("button", { name: "Schlussrechnung erstellen" })).toBeVisible();
  // Auch die Abschlagsrechnung führt dorthin, nicht in einen leeren Entwurf
  await gehe(page, abschlag);
  await page.getByRole("region", { name: "Angaben" }).getByRole("button", { name: "Schlussrechnung erstellen" }).click();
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

test("Bonus gutschreiben, mit einer Rechnung verrechnen, zurücknehmen und stornieren", async () => {
  await gehe(page, "/rechnungen/korrektur");
  const form = page.getByRole("region", { name: "Angaben zur Korrektur" });
  await form.getByRole("button", { name: "Entwurf anlegen" }).click();
  await expect(form.getByText("Wähle den Kunden.")).toBeVisible();
  await kundeWaehlen(page, "Hochbau Nord GmbH · Hamburg");
  await form.getByRole("button", { name: "Rechnung nennen" }).click();
  await form.getByLabel("Nummer 1").fill("ALT-2025-17");
  await form.getByLabel("Datum 1").fill(`${new Date().getFullYear() - 1}-12-01`);
  await form.getByLabel("Wofür").fill("Jahresbonus");
  await form.getByLabel("Betrag netto").fill("1.000,00");
  await expect(form.getByText("1.190,00 €")).toBeVisible();
  await pickOption(form.getByRole("combobox", { name: "Grund (optional)" }), "Jahresbonus");
  await form.getByRole("checkbox", { name: "Grund auf dem Beleg nennen" }).check();
  expect(await axeVerstoesse(page)).toEqual([]);
  await form.getByRole("button", { name: "Entwurf anlegen" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const bezug = await editorAbschnittOeffnen(page, "Grund und Bezug");
  await expect(bezug.getByLabel("Nummer 1")).toHaveValue("ALT-2025-17");
  await expect(bezug.getByRole("checkbox", { name: "Grund auf dem Beleg nennen" })).toBeChecked();
  await festschreiben();
  const angaben = page.getByRole("region", { name: "Angaben" });
  await expect(angaben).toContainText("ALT-2025-17 vom");
  await expect(angaben).toContainText("Jahresbonus");

  const zahlungen = page.getByRole("region", { name: "Zahlungen" });
  const dialog = await zahlungErfassen(page);
  await expect(dialog.getByRole("radio", { name: "Bar aus der Kasse" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Verrechnung" }).check();
  await expect(dialog.getByLabel("Betrag", { exact: true })).toHaveValue("1.190,00");
  await dialog.getByLabel("Betrag", { exact: true }).fill("1.190,01");
  await dialog.getByRole("button", { name: "Buchen" }).click();
  await expect(dialog.getByText(/höchstens 1\.190,00/)).toBeVisible();
  await dialog.getByLabel("Betrag", { exact: true }).fill("1.190,00");
  await dialog.getByRole("button", { name: "Buchen" }).click();
  await expect(zahlungen.getByText(/Verrechnet mit \d/)).toBeVisible();
  await expect(zahlungen.getByRole("button", { name: "Zahlung erfassen" })).toBeHidden();
  await zahlungen.getByRole("button", { name: "Zurücknehmen" }).click();
  await bestaetigen(page, "Zurücknehmen");
  await expect(zahlungen.getByText("aufgehoben")).toBeVisible();

  await page.getByRole("region", { name: "Korrigieren" }).getByRole("button", { name: "Stornieren" }).click();
  const storno = page.getByRole("alertdialog", { name: "Korrektur stornieren?" }).or(page.getByRole("dialog", { name: "Korrektur stornieren?" }));
  await expect(storno.getByRole("checkbox", { name: "Grund auf dem Beleg nennen" })).toBeDisabled();
  await bestaetigen(page, "Stornieren");
  await expect(page.getByText(/Stornorechnung/).first()).toBeVisible();
});

test("Bauabzugsteuer an der Schlussrechnung eintragen", async () => {
  await gehe(page, seiten.at(-2)!);
  const zahlungen = page.getByRole("region", { name: "Zahlungen" });
  const dialog = await zahlungErfassen(page);
  await dialog.getByRole("radio", { name: "Bauabzugsteuer" }).check();
  await dialog.getByRole("button", { name: "Buchen" }).click();
  await expect(zahlungen.getByText(/Bauabzugsteuer am/)).toBeVisible();
});

test("Auftragsbestätigung kopieren, die alte archivieren, suchen und zurückholen", async () => {
  await gehe(page, "/auftragsbestaetigungen");
  const liste = page.getByRole("region", { name: "Liste der Auftragsbestätigungen" });
  const alt = ((await liste.locator("a.table-row .mono").first().textContent()) ?? "").trim();
  await liste.locator("a.table-row").first().click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Kopieren" }).click();
  await expect(page.getByText(`Kopie von ${alt}`)).toBeVisible();
  await warteAufSeite(page);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Trockenbauarbeiten");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/auftragsbestaetigungen\?suche=/, { timeout: 30_000 });

  await gehe(page, "/auftragsbestaetigungen");
  await expect(liste.locator("a.table-row")).toHaveCount(2);
  await liste.getByRole("button", { name: `Weitere Aktionen: ${alt}, Hochbau Nord GmbH` }).click();
  await page.getByRole("menuitem", { name: "Archivieren" }).click();
  const frage = page.getByRole("dialog", { name: `Auftragsbestätigung ${alt} archivieren?` });
  await frage.getByLabel("Grund (optional)").fill("Neue Fassung");
  await frage.getByRole("button", { name: "Archivieren" }).click();
  await expect(liste.locator("a.table-row")).toHaveCount(1);
  await expect(liste.getByText(alt)).toBeHidden();
  await page.getByRole("searchbox", { name: "Auftragsbestätigungen durchsuchen" }).fill(alt);
  await expect(liste.getByText("Archiviert")).toBeVisible();

  await gehe(page, "/auftragsbestaetigungen");
  await page.getByRole("link", { name: "Archiv (1)" }).click();
  await expect(liste.locator("a.table-row")).toHaveCount(1);
  expect(await axeVerstoesse(page)).toEqual([]);
  await liste.locator("a.table-row").click();
  await expect(page.getByText(/Archiviert am .*: Neue Fassung/)).toBeVisible();
  await page.getByRole("button", { name: "Aus dem Archiv holen" }).click();
  await expect(page.getByRole("button", { name: "Archivieren" })).toBeVisible();
});

test("Erledigte Rechnungen auf einmal archivieren", async () => {
  await gehe(page, "/rechnungen");
  const liste = page.getByRole("region", { name: "Rechnungsliste" });
  const vorher = await liste.locator("a.table-row").count();
  await page.getByRole("button", { name: "Erledigte archivieren" }).click();
  const frage = page.getByRole("dialog", { name: "Erledigte Rechnungen archivieren?" });
  await expect(frage.getByText("Bis dahin ist nichts zu archivieren.")).toBeVisible();
  await expect(frage.getByRole("button", { name: "Archivieren" })).toBeDisabled();
  await frage.getByLabel("Belegdatum bis").fill(`31.12.${new Date().getFullYear()}`);
  const anzahl = Number.parseInt((await frage.getByText(/^\d+ Rechnung(en)?$/).textContent()) ?? "", 10);
  expect(await axeVerstoesse(page)).toEqual([]);
  await frage.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByText(/^\d+ Rechnung(en)? archiviert\.$/)).toBeVisible();
  await expect(liste.locator("a.table-row")).toHaveCount(vorher - anzahl);
  await expect(page.getByRole("link", { name: `Archiv (${anzahl})` })).toBeVisible();
});

test("ohne Fehler im Browser", () => {
  expect(pageErrors).toEqual([]);
});
