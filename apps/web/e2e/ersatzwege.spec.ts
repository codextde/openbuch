import { addDays } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { umsatzWaehlen } from "./bank-panel.ts";
import { currentDay } from "./daten.ts";
import { axeVerstoesse, dkb, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/*
 * Wege für das, was eine Zulassung oder einen Vertrag braucht (docs/was-openbuch-nicht-kann.md): Abschlüsse der Registrierkasse einlesen,
 * Belege an die Upload-Adresse der Kanzlei geben und ein Schreiben an die Bank. Gerechnet wird in
 * packages/import/src/openbuch/kassenabschluss.test.ts, modules/kanzleiversand/versand.test.ts und auswertungen/bankschreiben.test.ts.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
});

test.afterAll(async () => {
  try {
    expect(pageErrors).toEqual([]);
  } finally {
    await page?.context().close();
  }
});

const heute = currentDay();

test("liest Tagesabschlüsse aus einer Tabelle, bucht die gewählten und erkennt sie wieder", async () => {
  await gehe(page, "/kasse");
  await page.getByRole("link", { name: "Kassenabschlüsse einlesen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Kassenabschlüsse einlesen" })).toBeVisible();
  const zeilen = ["Datum;Z-Nummer;Umsatz 19 %;Karte", `${addDays(heute, -1)};41;119,00;50,00`, `${heute};42;238,00;`, `${addDays(heute, 9)};43;119,00;`];
  await page.getByLabel("Datei", { exact: true }).setInputFiles({ name: "kasse.csv", mimeType: "text/csv", buffer: Buffer.from(zeilen.join("\r\n")) });
  await expect(page.getByRole("heading", { name: "3 Tage in der Datei" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Z 43/ })).toContainText("Der Tag liegt in der Zukunft.");
  await page.getByLabel("Wer zahlt „Karte“ aus?").fill("SumUp");
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.setViewportSize(HANDY);
  expect(await axeVerstoesse(page)).toEqual([]);
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "2 Tage buchen" }).click());
  await expect(page.getByText("2 Tage gebucht.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Z 41/ })).toContainText("Schon im Kassenbuch");
  await expect(page.getByRole("button", { name: "0 Tage buchen" })).toBeDisabled();
  // Unter einem anderen Namen ist es eine andere Kasse: Den Tag gibt es schon, also entscheidet der Mensch
  await page.getByLabel("Name der Kasse").fill("Theke");
  await expect(page.getByRole("row", { name: /Z 41/ })).toContainText("An diesem Tag steht schon eine Tageseinnahme im Kassenbuch (Z 41)");
  await expect(page.getByRole("row", { name: /Z 41/ }).getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "0 Tage buchen" })).toBeDisabled();
});

test("stellt den Belegversand an die Kanzlei ein", async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, "/einstellungen?bereich=steuerberatung");
  const karte = page.getByRole("region", { name: "Belege von selbst weitergeben" });
  await karte.getByRole("checkbox", { name: "Belege jede Stunde senden" }).check();
  await expect(karte.getByText("Richte zuerst dein")).toBeVisible();
  await karte.getByLabel("Adresse für Eingangsbelege").fill("belege@example.de");
  await mitServerAufrufen(page, () => karte.getByRole("button", { name: "Speichern" }).click());
  await gehe(page, "/einstellungen?bereich=steuerberatung");
  await expect(karte.getByLabel("Adresse für Eingangsbelege")).toHaveValue("belege@example.de");
  await expect(karte.getByText("Gesendet", { exact: true })).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("schreibt der Bank zu einem Umsatz und nennt die Frist", async () => {
  await gehe(page, "/bank");
  const tag = dkb(heute);
  const spalten = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
  const zeile = [tag, tag, "Gebucht", "Mustermann IT", "Studio Beispiel", "Beitrag Oktober", "Ausgang", "DE02120300000000202051", "-39,90", "", "", ""]
    .map((c) => `"${c}"`)
    .join(";");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({
    name: "auszug.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${spalten}\n${zeile}\n`),
  });
  const umsatz = page.locator(".tx-row").filter({ hasText: "Studio Beispiel" });
  await expect(umsatz).toBeVisible();
  await umsatzWaehlen(umsatz);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await panel.getByRole("button", { name: "Nachweisen oder reklamieren" }).click();
  const bereich = panel.getByRole("region", { name: "Nachweis und Schreiben an die Bank" });
  await bereich.getByLabel("Nachweis oder Schreiben an die Bank").selectOption({ label: "Lastschrift zurückgeben" });
  await expect(bereich.getByText(addDays(heute, 56).split("-").reverse().join("."))).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), bereich.getByRole("link", { name: "Als PDF" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Rueckgabe-einer-Lastschrift.*\.pdf$|^Rückgabe-einer-Lastschrift.*\.pdf$/);
  expect(await axeVerstoesse(page)).toEqual([]);
});
