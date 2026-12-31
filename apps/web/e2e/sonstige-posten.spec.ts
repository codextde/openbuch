import { expect, type Page, test } from "@playwright/test";
import { direktBuchen, umsatzWaehlen } from "./bank-panel.ts";
import { currentDay } from "./daten.ts";
import { axeVerstoesse, dkb, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/*
 * Sonstige Posten (docs/sonstige-posten.md): Kaution anlegen, Eingang und Rückzahlung im Bankabgleich, einen Teil einbehalten und die Buchung
 * stornieren. Gerechnet wird in packages/core/src/openbuch/posten.ts und modules/posten/posten.test.ts.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
let seite = "";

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

const SPALTEN = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;

/** Ein Umsatz mit dem Mieter aus dem Kontoauszug, zugeordnet, wie OpenBuch ihn vorbelegt */
async function umsatzZuordnen(betrag: string, zweck: string) {
  const eingang = !betrag.startsWith("-");
  const [von, an] = eingang ? ["Tischlerei Beispiel", "Mustermann IT"] : ["Mustermann IT", "Tischlerei Beispiel"];
  const tag = dkb(currentDay());
  const zeile = [tag, tag, "Gebucht", von!, an!, zweck, eingang ? "Eingang" : "Ausgang", "DE02120300000000202051", betrag, "", "", ""]
    .map((c) => `"${c}"`)
    .join(";");
  await gehe(page, "/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({
    name: `auszug-${betrag}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(`\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${SPALTEN}\n${zeile}\n`),
  });
  const umsatz = page.locator(".tx-row").filter({ hasText: "Tischlerei Beispiel" });
  await expect(umsatz).toBeVisible();
  await umsatzWaehlen(umsatz);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await direktBuchen(panel);
  await panel.getByLabel("Buchen als").selectOption("posten");
  await expect(panel.getByLabel("Posten")).toContainText("Kaution Lagerraum");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
}

const bestand = () => page.getByRole("region", { name: "Bestand" });

test("legt eine Kaution an und ordnet ihr den Eingang zu", async () => {
  await gehe(page, "/sonstige-posten");
  await expect(page.getByText("Noch kein Posten.")).toBeVisible();
  await page.locator(".page-head").getByRole("button", { name: "Posten anlegen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(dialog.getByText("Gib dem Posten einen Namen.")).toBeVisible();
  await dialog.getByLabel("Bezeichnung").fill("Kaution Lagerraum");
  await dialog.getByLabel("Mit wem").fill("Tischlerei Beispiel");
  await dialog.getByLabel("Betrag laut Vertrag").fill("1.500,00");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Kaution Lagerraum" })).toBeVisible();
  seite = new URL(page.url()).pathname;
  await expect(bestand()).toContainText("Noch nichts gebucht");

  await umsatzZuordnen("1500,00", "Kaution");
  await gehe(page, seite);
  await expect(bestand()).toContainText(/1\.500,00.*zurückzuzahlen/);
});

test("behält einen Teil für den Schaden ein, storniert und bucht ihn richtig", async () => {
  const einbehalten = async (betrag: string) => {
    await page.getByRole("button", { name: "Teil einbehalten" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Betrag").fill(betrag);
    await dialog.getByLabel("Wofür").fill("Tor verbogen");
    await dialog.getByRole("button", { name: "Buchen" }).click();
    await expect(dialog).toHaveCount(0);
  };
  await einbehalten("810,00");
  await expect(bestand()).toContainText("690,00");
  await page.getByRole("button", { name: /^Tor verbogen vom .* stornieren$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stornieren" }).click();
  await expect(bestand()).toContainText("1.500,00");
  await einbehalten("180,00");
  await expect(bestand()).toContainText("1.320,00");
});

test("zahlt den Rest zurück; der Posten ist ausgeglichen", async () => {
  await umsatzZuordnen("-1320,00", "Rückzahlung Kaution Lagerraum");
  await gehe(page, "/sonstige-posten");
  await expect(page.getByRole("region", { name: "Ausgeglichen" }).getByRole("row", { name: /Kaution Lagerraum/ })).toBeVisible();
});

test("Liste und Posten am Handy ohne axe-Verstöße", async () => {
  for (const adresse of ["/sonstige-posten", seite, "/sonstige-posten?neu=1"]) {
    await gehe(page, adresse);
    for (const groesse of [HANDY, { width: 1440, height: 900 }]) {
      await page.setViewportSize(groesse);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      expect(await axeVerstoesse(page)).toEqual([]);
    }
  }
});
