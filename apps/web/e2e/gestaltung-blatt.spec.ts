import AxeBuilder from "@axe-core/playwright";
import { renderInvoicePdf } from "@haben/dokumente";
import { expect, type Page, test } from "@playwright/test";
import { sampleDocument } from "../../../packages/dokumente/src/samples.ts";
import { dialog, editor, einstellungen, gesetzt, gestaltungEinrichten, gestaltungOeffnen, panel, ruhigesBlatt, WCAG } from "./gestaltung.ts";
import { HANDY } from "./kopfzeile.ts";
import { warteAufHydrierung } from "./warten.ts";

/** Gestaltung der Belege: Folgeseiten, Spalten der Positionen, Schriftgrößen, Anschrift und die eigene Folgeseite des Briefpapiers. Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts). */

gestaltungEinrichten();

const karte = (page: Page) => page.getByRole("region", { name: "Folgeseiten, Spalten und Schriftgrößen" });
const spalten = (page: Page) => karte(page).getByRole("list", { name: "Spalten der Positionen" }).locator("label").allTextContents();

test("Spalten mit der Tastatur ordnen und umbenennen, Anschrift verschieben; die Vorschau richtet sich danach", async ({ browser }) => {
  const page = await einstellungen(browser);
  const feld = karte(page).getByLabel("Anschrift von links (mm)");
  const speichern = karte(page).getByRole("button", { name: "Speichern" });
  await test.step("Der Fokus bleibt am Pfeil, am Rand geht er an den anderen", async () => {
    const menge = karte(page).getByRole("button", { name: "Menge weiter nach links" });
    await menge.press("Enter");
    await expect(menge).toBeFocused();
    expect(await spalten(page)).toEqual(["Pos.", "Art.-Nr.", "GTIN", "Menge", "Beschreibung", "Einzelpreis", "Rabatt", "USt", "Netto"]);
    await expect(karte(page).getByText("Menge: jetzt an Stelle 4 von 9")).toHaveCount(1);
    await karte(page).getByRole("button", { name: "GTIN weiter nach links" }).press("Enter");
    await expect(karte(page).getByRole("button", { name: "GTIN weiter nach rechts" })).toBeFocused();
    await karte(page).getByRole("textbox", { name: "Menge" }).fill("Umfang");
  });
  await test.step("Eine zu große Zahl hält das Speichern auf; außerhalb des Fensters steht eine Warnung", async () => {
    await feld.fill("60 mm");
    await expect(feld).toHaveAccessibleDescription(/Höchstens 40\smm/);
    await speichern.click();
    await expect(feld).toBeFocused();
    await feld.fill("36");
    await expect(karte(page).getByText("nicht mehr ganz im Fenster eines Umschlags")).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).include('[aria-labelledby="feinheiten-heading"]').analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await feld.fill("");
    await expect(karte(page).getByText("nicht mehr ganz im Fenster eines Umschlags")).toHaveCount(0);
    await speichern.click();
    await expect(karte(page).getByRole("status")).toContainText("Gespeichert");
  });
  await page.reload();
  await warteAufHydrierung(page);
  expect((await spalten(page)).slice(1, 5)).toEqual(["GTIN", "Art.-Nr.", "Menge", "Beschreibung"]);
  await expect(karte(page).getByRole("textbox", { name: "Menge" })).toHaveValue("Umfang");

  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  await gestaltungOeffnen(page);
  const gewaehlt = await ruhigesBlatt(page);
  await expect(panel(page).getByRole("textbox", { name: "Menge" })).toHaveValue("Umfang");
  await panel(page).getByLabel("Einzelpreis zeigen").uncheck();
  await expect.poll(() => gesetzt(page)).not.toBe(gewaehlt);
  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect.poll(() => gesetzt(page)).toBe(gewaehlt);
  await page.context().close();
});

test("Absenderzeile, Logo an der Anschrift und Schrift am Tabellenkopf: die Vorschau zeigt es vor dem Speichern, jede Gruppe geht zurück", async ({
  browser,
}) => {
  const page = await einstellungen(browser);
  const blatt = karte(page).getByRole("img", { name: /^Beispielrechnung, Seite 1 von/ });
  const quelle = async () => (await blatt.getAttribute("src")) ?? "";
  await expect(blatt).toBeVisible({ timeout: 60_000 });
  const ausgang = await quelle();
  await karte(page).getByLabel("Kleine Absenderzeile über der Anschrift").uncheck();
  await expect(karte(page).getByText("Name und Anschrift gehören auf jede Rechnung")).toBeVisible();
  await expect.poll(quelle, { timeout: 60_000 }).not.toBe(ausgang);
  await karte(page).getByRole("combobox", { name: "Tabellenkopf: Größe" }).click();
  await page.getByRole("option", { name: "120 %" }).click();
  await karte(page).getByRole("button", { name: "Schriftgrößen zurücksetzen" }).click();
  await expect(karte(page).getByRole("combobox", { name: "Tabellenkopf: Größe" })).toHaveText("100 %");
  await expect(karte(page).getByRole("heading", { name: "Schriftgrößen", exact: true })).toBeFocused();
  await karte(page).getByRole("button", { name: "Speichern" }).click();
  await expect(karte(page).getByRole("status").last()).toContainText("Gespeichert");

  const logo = page.getByRole("region", { name: "Logo und Blatt" });
  await logo.getByRole("group", { name: "Stelle des Logos" }).getByRole("button", { name: "Neben Anschrift" }).click();
  await logo.getByRole("button", { name: "Speichern" }).click();
  await expect(logo.getByRole("status").last()).toContainText("Gespeichert");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(karte(page).getByLabel("Kleine Absenderzeile über der Anschrift")).not.toBeChecked();
  await expect(logo.getByRole("button", { name: "Neben Anschrift" })).toHaveAttribute("aria-pressed", "true");
  await page.context().close();
});

test("Ein Briefpapier mit zwei Seiten gibt den Folgeseiten ihre eigene; ein Bild hat nur eine", async ({ browser }) => {
  const page = await einstellungen(browser);
  const brief = page.getByRole("region", { name: "Briefpapier" });
  const eigene = brief.getByRole("button", { name: "Eigene Folgeseite" });
  const doc = sampleDocument();
  const buffer = Buffer.from(await renderInvoicePdf({ ...doc, lines: Array.from({ length: 40 }, () => doc.lines[0]!) }));
  await expect(eigene).toHaveCount(0);
  await brief.getByLabel("Datei für das Briefpapier").setInputFiles({ name: "briefpapier.pdf", mimeType: "application/pdf", buffer });
  await expect(brief.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await eigene.click();
  await brief.getByLabel("Rand oben (mm)").fill("40");
  await brief.getByRole("button", { name: "Speichern" }).click();
  await expect(brief.getByRole("status").last()).toContainText("Gespeichert");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(eigene).toHaveAttribute("aria-pressed", "true");
  await expect(brief.getByLabel("Rand oben (mm)")).toHaveValue("40");
  await brief.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(eigene).toHaveCount(0);
  await expect(brief.getByRole("button", { name: "Erste Seite" })).toHaveAttribute("aria-pressed", "true");
  await page.context().close();
});

test("Am Handy passt alles in die Breite, und die Vorschau lässt sich nicht verschieben", async ({ browser }) => {
  const page = await editor(browser, HANDY);
  await gestaltungOeffnen(page);
  const pfeil = panel(page).getByRole("button", { name: "Einzelpreis weiter nach rechts" });
  await pfeil.scrollIntoViewIfNeeded();
  for (const ziel of [pfeil, panel(page).getByRole("combobox", { name: "Tabelle: Schnitt" })]) {
    const box = (await ziel.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(HANDY.width);
  }
  // Die Ansage der Spalten steht absolut und verlängerte sonst das ganze Fenster
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.context().close();
});
