import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { durchlaufSeite, einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Das Vorjahr einer KG, eigener Durchlauf mit leerer Datenbank: Komplementärin und Kommanditist mit Einlage, Kapital buchen, Vergütung,
 * Verteilung des Verlusts, Feststellung mit Übergabe, Abschluss mit E-Bilanz. Beträge und Buchungen prüfen die Tests unter
 * server/modules/jahreserklaerung/openbuch.
 */

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
const jahr = new Date().getFullYear() - 1;

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Name", { exact: true }).fill("Test & Söhne KG");
  await firma.getByLabel("Rechtsform").selectOption("kg");
  await firma.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
});

test.afterAll(async () => {
  await page.context().close();
});

test("Gesellschafter mit Haftung und Einlage eintragen", async () => {
  await gehe(page, "/gesellschafter");
  for (const [name, haftung, einlage, haftsumme] of [
    ["Nora Komplementärin", "vollhafter", "10.000", null],
    ["Kurt Kommanditist", "teilhafter", "5.000", "2.000"],
  ] as const) {
    await page.getByRole("button", { name: /^(Ersten Gesellschafter eintragen|Neuer Gesellschafter)$/ }).click();
    const person = page.getByRole("dialog", { name: "Neuer Gesellschafter" });
    await person.getByLabel("Name", { exact: true }).fill(name);
    await person.getByLabel("Haftung").selectOption(haftung);
    await person.getByRole("button", { name: "Speichern" }).click();
    await expect(person).toHaveCount(0);
    await page.getByRole("button", { name: `Einlage von ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`Einlage.*${name}`) });
    await dialog.getByLabel("Gilt ab").fill(`${jahr}-01-01`);
    await dialog.getByLabel("Vereinbarte Einlage (€)").fill(einlage);
    if (haftsumme) await dialog.getByLabel("Haftsumme (€)").fill(haftsumme);
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(page.getByRole("region", { name: "Gesellschafter" })).toContainText("2.000,00");
});

test("Einlagen buchen und die Kapitalkonten je Person sehen", async () => {
  await gehe(page, `/gesellschafter/kapital?jahr=${jahr}`);
  for (const name of ["Nora Komplementärin", "Kurt Kommanditist"]) {
    const karte = page.getByRole("region", { name });
    await karte.getByRole("button", { name: "Vereinbarte Einlage buchen" }).click();
    await expect(page.getByText(`Einlage von ${name} zum 01.01.${jahr} gebucht.`)).toBeVisible();
    await expect(karte.getByRole("button", { name: "Vereinbarte Einlage buchen" })).toHaveCount(0);
  }
  const kurt = page.getByRole("region", { name: "Kurt Kommanditist" });
  await expect(kurt.getByRole("row", { name: /^Kommanditkapital/ })).toContainText("5.000,00");
  await expect(kurt.getByRole("row", { name: /^Ausstehende Einlage/ })).toContainText("5.000,00");
});

test("eine Vergütung als Aufwand buchen, den Verlust verteilen und in den Kapitalkonten wiederfinden", async () => {
  await gehe(page, `/gesellschafter/steuern?jahr=${jahr}`);
  await page.getByRole("button", { name: "Vergütung buchen" }).click();
  const dialog = page.getByRole("dialog", { name: "Vergütung buchen" });
  await dialog.getByRole("textbox", { name: "Datum" }).fill(`${jahr}-12-31`);
  await dialog.getByLabel("Betrag (€)").fill("12.000");
  await dialog.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await gehe(page, `/gesellschafter/verteilung?jahr=${jahr}`);
  await expect(page.getByRole("heading", { name: /^Jahresfehlbetrag.*12\.000,00/ })).toBeVisible();
  await page.getByRole("button", { name: "Verteilung buchen" }).click();
  await expect(page.getByText(`Gebucht zum 31.12.${jahr}.`)).toBeVisible();
  // Schlüssel aus den Einlagen, zwei zu eins
  await gehe(page, `/gesellschafter/kapital?jahr=${jahr}`);
  await expect(page.getByRole("region", { name: "Kurt Kommanditist" }).getByRole("row", { name: /^Eigenkapital/ })).toContainText("4.000,00");
});

test("die Übergabe der Feststellung nennt beide Gesellschafter", async () => {
  await gehe(page, `/gesellschafter/steuern?jahr=${jahr}`);
  const feststellung = page.getByRole("region", { name: `Feststellung ${jahr}` });
  await expect(feststellung).toContainText("Kurt Kommanditist");
  const [csv] = await Promise.all([page.waitForEvent("download"), feststellung.getByRole("link", { name: "Als CSV" }).click()]);
  const inhalt = await readFile(await csv.path(), "utf8");
  for (const text of ["Nora Komplementärin", "Kurt Kommanditist", "12000,00"]) expect(inhalt).toContain(text);
  const [pdf] = await Promise.all([page.waitForEvent("download"), feststellung.getByRole("link", { name: "Übergabe als PDF" }).click()]);
  expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe("%PDF-");
});

test("der Jahresabschluss kennt die Verteilung und bietet die E-Bilanz an", async () => {
  await gehe(page, `/abschluss/${jahr}`);
  await expect(page.getByRole("heading", { name: /E-Bilanz/ }).first()).toBeVisible();
  await expect(page.getByText(/noch nicht auf die Gesellschafter verteilt/)).toHaveCount(0);
});

test("die Seiten sind barrierefrei, am Handy ohne waagrechtes Scrollen, und werfen keine Fehler", async () => {
  await ohneAxeVerstoesse(page, [
    "/gesellschafter",
    ...["kapital", "verteilung", "steuern"].map((seite) => `/gesellschafter/${seite}?jahr=${jahr}`),
    `/abschluss/${jahr}`,
    `/jahreserklaerung/${jahr}`,
  ]);
  expect(pageErrors).toEqual([]);
});
