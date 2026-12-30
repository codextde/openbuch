import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { pickOption } from "./pick-option.ts";
import { YEAR } from "./daten.ts";
import { axeVerstoesse, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/* Gebuchte AfA zurücknehmen, stornieren und neu erfassen, Inventarnummer und Drucksachen, in eigener Firma (e2e/durchlaeufe.ts). Die Beträge prüft anlagen-storno.test.ts. */

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(() => page.context().close());

test("Einrichtung", async () => {
  await einrichten(page);
});

const menue = async (page: Page, punkt: string | RegExp) => {
  await page.getByRole("button", { name: /^Aktionen für/ }).click();
  await page
    .getByRole("menuitem", { name: punkt })
    .or(page.getByRole("menuitemcheckbox", { name: punkt }))
    .click();
};

test("Anlage mit falscher Nutzungsdauer: AfA zurück, stornieren, neu erfassen und drucken", async () => {
  await gehe(page, "/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Hebebühne");
  await pickOption(form.getByRole("combobox", { name: "Art", exact: true }), "Sonstige Betriebs- und Geschäftsausstattung");
  await form.getByLabel("Anschaffungsdatum").fill(`${YEAR - 1}-01-10`);
  await form.getByLabel("Anschaffungskosten netto (€)").fill("12.000,00");
  await form.getByLabel("Nutzungsdauer in Jahren").fill("5");
  await form.getByLabel("Erster Tag in").fill(`${YEAR - 1}-02-01`);
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("11.800,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hebebühne" })).toBeVisible();

  await gehe(page, `/anlagen?jahr=${YEAR - 1}`);
  await page.getByRole("button", { name: `AfA ${YEAR - 1} buchen` }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /buchen/ })
    .click();
  const zeile = page.getByRole("link", { name: /Hebebühne/ });
  await expect(zeile).toContainText("Gebucht");
  await zeile.click();

  await menue(page, `AfA ${YEAR - 1} zurücknehmen`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "AfA zurücknehmen" })).toBeDisabled();
  await dialog.getByLabel("Grund").fill("Abgang vergessen");
  await dialog.getByRole("button", { name: "AfA zurücknehmen" }).click();
  await expect(page.getByText(`AfA ${YEAR - 1} zurückgenommen.`, { exact: false })).toBeVisible();

  await menue(page, "Anlage stornieren");
  await dialog.getByLabel("Grund").fill("Nutzungsdauer vertippt");
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Stornieren und neu erfassen" }).click();
  // Die neue Anlage ist noch nicht gebucht, die Nutzungsdauer also wieder frei
  await expect(form.getByLabel("Nutzungsdauer in Jahren")).toBeEnabled();
  await form.getByLabel("Nutzungsdauer in Jahren").fill("10");
  await form.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();

  const inventar = page.getByRole("form", { name: "Inventar" });
  await inventar.getByRole("button", { name: /übernehmen$/ }).click();
  await inventar.getByLabel("Standort").fill("Halle 2");
  await inventar.getByRole("button", { name: "Speichern" }).click();
  await expect(inventar.getByRole("button", { name: /übernehmen$/ })).toHaveCount(0);

  await gehe(page, "/anlagen");
  await page.getByRole("heading", { name: "Stornierte Anlagen" }).click();
  await expect(page.getByText(/Nutzungsdauer vertippt/)).toBeVisible();
  const [csv] = await Promise.all([page.waitForEvent("download"), menue(page, "Verzeichnis als CSV")]);
  const text = await readFile((await csv.path())!, "utf8");
  expect(text).toContain("Halle 2");
  expect(text.match(/Hebebühne/g)).toHaveLength(1);
  const etiketten = await page.request.get("/api/anlagen/etiketten.pdf");
  expect(etiketten.headers()["content-type"]).toBe("application/pdf");

  await menue(page, "AfA monatlich buchen");
  await dialog.getByRole("button", { name: "Einschalten" }).click();
  await expect(page.getByText("Eingeschaltet.", { exact: false })).toBeVisible();
  await menue(page, "AfA monatlich buchen");
  await expect(page.getByText("Ausgeschaltet.", { exact: false })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
