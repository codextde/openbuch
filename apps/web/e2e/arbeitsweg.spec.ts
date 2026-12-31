import { expect, type Page, test } from "@playwright/test";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/*
 * Wege zur Betriebsstätte (docs/anlagen-arbeitsweg.md): Firmenwagen mit 1-%-Regel übernehmen, Strecke und Tage eintragen, buchen, stornieren;
 * dazu der Rechner für den Dienstwagen. Gerechnet wird in packages/core/src/openbuch/arbeitsweg.ts und modules/arbeitsweg/arbeitsweg.test.ts.
 */
test.describe.configure({ mode: "serial" });

const JAHR = 2025;
const SEITE = `/arbeitsweg?jahr=${JAHR}`;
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

const karte = () => page.getByRole("region", { name: "Kombi" });

test("trägt Strecke und Tage ein und zeigt gleich, was herauskommt", async () => {
  await gehe(page, SEITE);
  await expect(page.getByText(`${JAHR} gehört kein Auto zum Betrieb.`)).toBeVisible();
  await gehe(page, "/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Kombi");
  await form.getByLabel("Anschaffungsdatum").fill("2024-01-10");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("36.000,00");
  await form.getByLabel("Erster Tag in Haben").fill(`${JAHR}-01-01`);
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("30.000,00");
  await form.getByRole("checkbox", { name: /^Auch privat genutzt/ }).check();
  await form.getByLabel("Bruttolistenpreis (€)").fill("45.000,00");
  await form.getByRole("combobox", { name: "Antrieb", exact: true }).click();
  await page.getByRole("option", { name: "Verbrenner", exact: true }).click();
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("link", { name: "Wege eintragen" })).toBeVisible();

  await gehe(page, SEITE);
  await karte().getByRole("button", { name: "Wege eintragen" }).click();
  await karte().getByLabel("Kilometer einfach").first().fill("20");
  await karte().getByLabel("Tage je Monat").fill("31");
  await karte().getByRole("button", { name: "In alle Monate übernehmen" }).click();
  await karte().getByRole("button", { name: "Speichern" }).click();
  await expect(karte().getByText("Der Monat hat nur 28 Tage.")).toBeVisible();
  await karte().getByLabel("Tage je Monat").fill("18");
  await karte().getByRole("button", { name: "In alle Monate übernehmen" }).click();
  // 45.000 € × 0,03 % × 20 km × 12; Pauschale 2025: 216 Tage × 20 km × 0,30 €
  await expect(karte()).toContainText(/−?-?3\.240,00/);
  await expect(karte()).toContainText("1.296,00");
  await expect(karte()).toContainText(/Dein Gewinn steigt um\s*1\.944,00/);
  await mitServerAufrufen(page, () => karte().getByRole("button", { name: "Speichern" }).click());
  await expect(karte().getByText("Gespeichert.")).toBeVisible();
  await expect(karte().getByText(`Zuerst buchst du AfA und Privatnutzung ${JAHR}`)).toBeVisible();
});

test("bucht nach der Privatnutzung, storniert und bucht wieder", async () => {
  await gehe(page, `/anlagen?jahr=${JAHR}`);
  await page
    .getByRole("button", { name: `AfA und Privatnutzung ${JAHR} buchen` })
    .or(page.getByRole("button", { name: `AfA ${JAHR} buchen` }))
    .click();
  await mitServerAufrufen(page, () =>
    page
      .getByRole("dialog")
      .getByRole("button", { name: /buchen$/ })
      .click(),
  );
  await gehe(page, SEITE);
  const buchen = async () => {
    await karte().getByRole("button", { name: "Buchen" }).click();
    const dialog = page.getByRole("dialog", { name: `Wege ${JAHR} mit Kombi buchen` });
    await expect(dialog).toContainText("1.944,00");
    await dialog.getByRole("button", { name: "Buchen" }).click();
    await expect(karte().getByText("Gebucht", { exact: true })).toBeVisible();
  };
  await buchen();
  await gehe(page, `/buchungen?jahr=${JAHR}&zeitraum=m12`);
  await page.getByRole("link", { name: "Wege zur Betriebsstätte", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Wege zur Betriebsstätte ${JAHR}` })).toBeVisible();
  await karte().getByRole("button", { name: "Stornieren" }).click();
  await bestaetigen(page, "Stornieren");
  await expect(karte().getByText("Storniert. Du kannst die Monate wieder ändern.")).toBeFocused();
  await buchen();
});

test("rechnet den Dienstwagen eines Mitarbeiters", async () => {
  await gehe(page, SEITE);
  await page.getByRole("link", { name: "Dienstwagen berechnen" }).click();
  await page.getByLabel("Bruttolistenpreis (€)").fill("45.000,00");
  await page.getByLabel("Kilometer einfach").fill("20");
  await expect(page.getByText(/Geldwerter Vorteil im Monat\s*720,00/)).toBeVisible();
  // Den Verbrenner mit 0,03 % rechnet der Lohn aus den Stammdaten; als Sachbezug von Hand stünde er doppelt da
  await expect(page.getByText("Das rechnet die Lohnabrechnung selbst")).toBeVisible();
  await page.getByText("0,002 % je Fahrt").click();
  await page.getByLabel("Fahrten in diesem Monat").fill("8");
  await expect(page.getByText(/Geldwerter Vorteil im Monat\s*594,00/)).toBeVisible();
  await expect(page.getByText("rechnet die Lohnabrechnung nicht selbst")).toBeVisible();
  // Ein Plug-in-Hybrid ist nur begünstigt, wenn er weit genug elektrisch fährt
  await pickOption(page.getByRole("combobox", { name: "Antrieb", exact: true }), "Plug-in-Hybrid");
  await page.getByLabel("Angeschafft am").fill("01.03.2025");
  await page.getByLabel("Angeschafft am").press("Tab");
  await expect(page.getByText(/Geldwerter Vorteil im Monat\s*297,00/)).toBeVisible();
  await expect(page.getByText(/mindestens 80\s*km rein elektrischer Reichweite/)).toBeVisible();
  await pickOption(page.getByRole("combobox", { name: "Satz je Monat" }), "1 %");
  await expect(page.getByText(/Geldwerter Vorteil im Monat\s*594,00/)).toBeVisible();
});

test("Seite und Rechner am Handy ohne axe-Verstöße", async () => {
  for (const adresse of [SEITE, `/arbeitsweg?jahr=${JAHR + 1}`, "/arbeitsweg?dienstwagen=1"]) {
    await gehe(page, adresse);
    for (const groesse of [HANDY, { width: 1440, height: 900 }]) {
      await page.setViewportSize(groesse);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      expect(await axeVerstoesse(page)).toEqual([]);
    }
  }
});
