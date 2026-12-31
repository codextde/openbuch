import { expect, type Page, test } from "@playwright/test";
import { durchlaufSeite, einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Limited mit deutscher Zweigniederlassung (docs/limited.md) und ein stiller Gesellschafter (docs/stille-gesellschaft.md), eigener Durchlauf
 * mit leerer Datenbank. Buchungen prüfen modules/posten/posten.test.ts und modules/jahreserklaerung/openbuch/limited.test.ts.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
let posten = "";

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
});

test.afterAll(async () => {
  await page.context().close();
});

test("Rechtsform Limited: Register im Gründungsstaat und deutsche Zweigniederlassung eintragen", async () => {
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Name", { exact: true }).fill("Example Trading Ltd.");
  await firma.getByLabel("Rechtsform").selectOption("ltd");
  for (const [feld, wert] of [
    ["Sitz", "Dublin, Irland"],
    ["Register im Gründungsstaat", "Companies Registration Office"],
    ["Registernummer", "123456"],
    ["Ort der Zweigniederlassung", "Regensburg"],
    ["Registergericht der Zweigniederlassung", "Amtsgericht Regensburg"],
    ["Registernummer der Zweigniederlassung", "HRB 12345"],
    ["Geschäftsführer", "Erika Mustermann"],
  ] as const)
    await firma.getByLabel(feld, { exact: true }).fill(wert);
  await firma.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await gehe(page, "/einstellungen?bereich=firma");
  await expect(page.getByLabel("Registernummer der Zweigniederlassung", { exact: true })).toHaveValue("HRB 12345");
});

test("Einlage eines stillen Gesellschafters übernehmen und seinen Gewinnanteil gutschreiben", async () => {
  await gehe(page, "/sonstige-posten?neu=1");
  const neu = page.getByRole("dialog", { name: "Posten anlegen" });
  await neu.getByLabel("Art", { exact: true }).selectOption("stilleBeteiligung");
  await neu.getByLabel("Bezeichnung").fill("Einlage Erika Beispiel");
  await neu.getByLabel(/^War schon offen/).check();
  await neu.getByLabel("Offener Betrag (€)").fill("20.000,00");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Einlage Erika Beispiel" })).toBeVisible();
  posten = new URL(page.url()).pathname;

  await page.getByRole("button", { name: "Gewinnanteil gutschreiben" }).click();
  const dialog = page.getByRole("dialog", { name: "Gewinnanteil gutschreiben" });
  await dialog.getByLabel("Gewinnanteil (€)").fill("1.000,00");
  await expect(dialog.getByRole("status")).toContainText(/250,00.*Kapitalertragsteuer.*13,75.*736,25/);
  await dialog.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Bestand" })).toContainText("21.000,00");
});

test("Firmendaten und Posten sind barrierefrei und werfen keine Fehler", async () => {
  await ohneAxeVerstoesse(page, ["/einstellungen?bereich=firma", posten]);
  expect(pageErrors).toEqual([]);
});
