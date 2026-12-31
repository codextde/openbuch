import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { direktBuchen, umsatzWaehlen } from "./bank-panel.ts";
import { bruttoFeld, gesamtLautBeleg, kategorieFeld, satzFeld } from "./beleg-positionen.ts";
import { receiptJpeg } from "./belegbild.ts";
import { currentDay } from "./daten.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, dkb, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { HANDY } from "./kopfzeile.ts";
import { pickTaxRate } from "./pick-tax-rate.ts";
import { gehe, mitServerAufrufen, warteAufHydrierung } from "./warten.ts";

/*
 * Reisekosten (docs/reisekosten.md): Reise einer beschäftigten Person als Entwurf und gebucht, ausgezahlt über den Bankabgleich, dann die
 * eigene Reise samt Storno und Kopie. Gerechnet wird in packages/core/src/openbuch/reisekosten und modules/reisen/reisen.test.ts.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  const sql = testClient(databaseUrlFuer("reisekosten"));
  await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, iban)
    values (1, 'Alex', 'Beispiel', '1990-01-01', 'beschaeftigt', 300000, '2020-01-01', 'DE02120300000000202051')`;
  await sql.end();
});

test.afterAll(async () => {
  try {
    expect(pageErrors).toEqual([]);
  } finally {
    await page?.context().close();
  }
});

/** So viele Tage vor heute, wie man es ins Feld tippt */
const vor = (tage: number) => dkbLang(new Date(Date.parse(currentDay()) - tage * 86_400_000).toISOString().slice(0, 10));
const dkbLang = (iso: string) => iso.split("-").reverse().join(".");

async function zeitraum(beginn: string, ende: string) {
  for (const [feld, wert] of [["Beginn", beginn] as const, ["Ende", ende] as const]) {
    await page.getByLabel(feld, { exact: true }).fill(wert);
    await page.getByLabel(feld, { exact: true }).press("Tab");
  }
}

const zusammen = () => page.getByRole("region", { name: "Zusammen" });

/** Importiert einen Umsatz mit der beschäftigten Person und bucht ihn auf den Posten der Reise, den OpenBuch vorschlägt */
async function umsatzZuordnen(betrag: string, davor = "") {
  const spalten = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
  const tag = dkb(currentDay());
  const eingang = !betrag.startsWith("-");
  const [von, an] = eingang ? ["Alex Beispiel", "Mustermann IT"] : ["Mustermann IT", "Alex Beispiel"];
  const zweck = `${davor}Reisekosten RK-${vor(1).slice(-4)}-0001`;
  const zeile = [tag, tag, "Gebucht", von!, an!, zweck, eingang ? "Eingang" : "Ausgang", "DE02120300000000202051", betrag, "", "", ""]
    .map((c) => `"${c}"`)
    .join(";");
  await gehe(page, "/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({
    name: `auszug-${betrag}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(`\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${spalten}\n${zeile}\n`),
  });
  const umsatz = page.locator(".tx-row").filter({ hasText: "Alex Beispiel" });
  await expect(umsatz).toBeVisible();
  await umsatzWaehlen(umsatz);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await direktBuchen(panel);
  await expect(panel.getByLabel("Buchen als")).toHaveValue("posten");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
}

test("rechnet die Reise einer beschäftigten Person beim Tippen und kürzt um gestelltes Frühstück", async () => {
  await gehe(page, "/reisekosten");
  await page.locator(".page-head").getByRole("link", { name: "Reise erfassen" }).click();
  await page.getByRole("radio", { name: "Mitarbeiter" }).check();
  await page.getByLabel("Ziel").fill("Berlin");
  await zeitraum(vor(3), vor(1));
  await expect(zusammen()).toContainText(/Auszuzahlen56,00/);
  await page
    .getByRole("group", { name: `Gestellte Mahlzeiten am ${vor(2)}` })
    .getByLabel("Frühstück")
    .check();
  await expect(zusammen()).toContainText(/Auszuzahlen50,40/);

  await page.getByRole("button", { name: "Fahrt hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Strecke" }).fill("Regensburg – Berlin und zurück");
  await page.getByRole("textbox", { name: "Kilometer" }).fill("500");
  await expect(zusammen()).toContainText(/Auszuzahlen200,40/);
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByText("Trag ein, warum du gereist bist.")).toBeVisible();
  await page.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf", { exact: true })).toBeVisible();
});

test("bucht den Entwurf und weist die Auszahlung im Bankabgleich zu", async () => {
  await page.getByLabel("Anlass").fill("Messe");
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Berlin · RK-\d{4}-0001$/ })).toBeVisible();
  const auszahlung = page.getByRole("region", { name: "Auszahlung" });
  await expect(auszahlung).toContainText(/Offen\s*200,40/);
  const abrechnung = await page.request.get((await page.getByRole("link", { name: "Abrechnung als PDF" }).getAttribute("href"))!);
  expect((await abrechnung.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const seite = page.url();

  await umsatzZuordnen("-200,40");
  await page.goto(seite);
  await expect(page.getByRole("region", { name: "Auszahlung" })).toContainText("Ausgezahlt");
});

test("nimmt die Rückgabe der Bank an und bietet die Auszahlung wieder an", async () => {
  const seite = page.url();
  await umsatzZuordnen("200,40", "Rückgabe ");
  await page.goto(seite);
  const auszahlung = page.getByRole("region", { name: "Auszahlung" });
  await expect(auszahlung).toContainText(/Offen\s*200,40/);
  await auszahlung.getByRole("button", { name: "Überweisung vorbereiten" }).click();
  await expect(auszahlung).toContainText(/Vorbereitet unter „Überweisungen“: 200,40/);
});

test("Formular und Abrechnung am Handy ohne axe-Verstöße", async () => {
  for (const adresse of [new URL(page.url()).pathname, "/reisekosten/neu", "/reisekosten"]) {
    await gehe(page, adresse);
    for (const groesse of [HANDY, { width: 1440, height: 900 }]) {
      await page.setViewportSize(groesse);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      expect(await axeVerstoesse(page)).toEqual([]);
    }
  }
});

test("storniert die eigene Reise und legt sie zum Korrigieren neu an", async () => {
  await gehe(page, "/reisekosten/neu");
  await page.getByLabel("Name", { exact: true }).fill("Max Mustermann");
  await page.getByLabel("Ziel").fill("Hamburg");
  await page.getByLabel("Anlass").fill("Kundentermin");
  await zeitraum(vor(5), vor(5));
  // Zwei Termine mit zwei Stunden im Betrieb dazwischen
  await page.getByLabel("Zwischendurch zu Hause oder im Betrieb").check();
  await page.getByLabel("Wie lange?").fill("morgens");
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByText("Trag die Dauer ein, etwa 1:30.")).toBeVisible();
  await page.getByLabel("Wie lange?").fill("0:30");
  await expect(zusammen()).toContainText("14,00");
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Hamburg · RK-/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Auszahlung" })).toHaveCount(0);

  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Korrigieren" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Grund").fill("Falscher Tag");
  await dialog.getByRole("button", { name: "Korrigieren" }).click();
  await expect(page.getByText("Ersetzt die stornierte Reise")).toBeVisible();
  await expect(page.getByLabel("Ziel")).toHaveValue("Hamburg");
  await expect(page.getByLabel("Wie lange?")).toHaveValue("0:30");
  await gehe(page, "/reisekosten");
  await expect(page.getByRole("row", { name: /Hamburg/ })).toHaveCount(2);
  await expect(page.getByText("Storniert")).toBeVisible();
});

test("nimmt das eigene Frühstück aus der Hotelrechnung", async ({ browser }) => {
  await gehe(page, "/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "hotel.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Hotel am Hafen GmbH") }]);
  await expect(page.getByText("hotel.jpg: abgelegt.")).toBeVisible();
  const sql = testClient(databaseUrlFuer("reisekosten"));
  const [beleg] = await sql`select id from documents where filename = 'hotel.jpg'`;
  await sql.end();
  await page.goto(`/belege/${beleg!.id}`);
  await warteAufHydrierung(page);
  await page.getByLabel("Belegdatum").fill(vor(1));
  await waehleKategorie(kategorieFeld(page), "uebernachtung");
  await pickTaxRate(satzFeld(page), "7");
  await bruttoFeld(page).fill("214,00");
  await gesamtLautBeleg(page).fill("214,00");

  await page.getByRole("button", { name: "Frühstück herausrechnen" }).click();
  const dialog = page.getByRole("dialog", { name: "Frühstück herausrechnen" });
  await dialog.getByRole("radio", { name: /Im Zimmerpreis/ }).check();
  await dialog.getByLabel("Zahl der Frühstücke").fill("2");
  await expect(dialog.getByLabel("Je Frühstück, brutto")).toHaveValue("5,60");
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Herausrechnen", exact: true }).click();
  await expect(bruttoFeld(page)).toHaveValue("202,80");
  await expect(bruttoFeld(page, 2)).toHaveValue("11,20");
  await expect(kategorieFeld(page, 2)).toHaveValue(/Eigene Verpflegung/);
  await expect(page.getByRole("button", { name: "Frühstück herausrechnen" })).toHaveCount(0);
});

test("erstattet dir die ausgelegte Hotelrechnung mit dem Tag deiner Zahlung", async () => {
  // Der Beleg aus dem Schritt davor ist noch offen
  await page.getByLabel("Lieferant", { exact: true }).fill("Hotel am Hafen GmbH");
  await page.getByLabel("Rechnungsnummer").fill("H-1");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await page.getByRole("dialog", { name: "Beleg buchen?" }).getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByRole("button", { name: "Buchen", exact: true })).toHaveCount(0);

  await gehe(page, "/reisekosten/neu");
  await page.getByLabel("Ziel").fill("Kiel");
  await page.getByLabel("Anlass").fill("Messe");
  await zeitraum(vor(3), vor(1));
  await page.getByRole("checkbox", { name: /Hotel am Hafen/ }).check();
  await expect(page.getByLabel("Bezahlt am")).toHaveValue(vor(1));
  await page.getByLabel("Bezahlt am").fill(vor(0));
  await page.getByLabel("Bezahlt am").press("Tab");
  await page.setViewportSize(HANDY);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Kiel · RK-/ })).toBeVisible();
  const sql = testClient(databaseUrlFuer("reisekosten"));
  const zahlungen = await sql`select date::text as tag, amount::int as betrag from openbuch_belegzahlungen`;
  await sql.end();
  expect(zahlungen.map((z) => [z.tag, z.betrag])).toEqual([[currentDay(), -214_00]]);
});
