import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { axeVerstoesse, dkb, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { currentDay } from "./daten.ts";
import { direktBuchen, umsatzWaehlen } from "./bank-panel.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { HANDY } from "./kopfzeile.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/*
 * Lohn aus der Abrechnung eines Lohnbüros (docs/lohnbuero.md): Summen von Hand buchen, die Zahlung des Finanzamts im Bankabgleich
 * zuordnen, den nächsten Monat aus einem DATEV-Buchungsstapel übernehmen, korrigieren. Gerechnet wird in packages/core/src/lohnbuero
 * und modules/lohnbuero/lohnbuero.test.ts. Beträge erfunden.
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

const zeile = (n: number) => page.getByRole("group", { name: `Zeile ${n}`, exact: true });

async function betraege(werte: readonly string[]) {
  for (const [i, wert] of werte.entries())
    await zeile(i + 1)
      .getByLabel("Betrag")
      .fill(wert);
}

/** Der Monat vor dem laufenden: Ihn schlägt das leere Formular vor */
const heute = new Date(`${currentDay()}T00:00:00Z`);
const vormonat = new Date(Date.UTC(heute.getUTCFullYear(), heute.getUTCMonth() - 1, 1));
const titel = (monat: Date) => new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(monat);

test("bucht die Summen des Lohnbüros und sagt, was fehlt", async () => {
  await gehe(page, "/lohn");
  await page.getByRole("link", { name: "Lohnbuchungen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lohnbuchungen" })).toBeVisible();
  await page.locator(".page-head").getByRole("link", { name: "Lohn buchen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lohn buchen" })).toBeVisible();

  await betraege(["4.080,00", "864,00", "2.034,00", "612,00", "1.718,00"]);
  await zeile(5).getByLabel("Text").fill("AOK Bayern");
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByText(/Unter „Zu zahlen und einbehalten“ fehlen 580,00/)).toBeFocused();

  await page.getByRole("region", { name: "Zu zahlen und einbehalten" }).getByRole("button", { name: "Zeile hinzufügen" }).click();
  await pickOption(zeile(6).getByRole("combobox", { name: "Art" }), "Firmenwagen");
  await zeile(6).getByLabel("Betrag").fill("580");
  await expect(zeile(6)).toContainText(/Darin 92,61.€ Umsatzsteuer/);
  await expect(page.getByText(/Beide Seiten sind gleich: 4\.944,00/)).toBeVisible();
  await page.getByRole("button", { name: "Buchen", exact: true }).click();

  await expect(page.getByRole("heading", { level: 1, name: `Lohn ${titel(vormonat)}` })).toBeVisible();
  const zahlen = page.getByRole("region", { name: "Zu zahlen" });
  await expect(zahlen.getByRole("row", { name: /Lohnsteuer/ })).toContainText("612,00");
  await expect(zahlen.getByRole("row", { name: /Lohnsteuer/ })).toContainText("Offen");
});

test("Lohnbuchung am Handy und ohne axe-Verstöße", async () => {
  for (const groesse of [HANDY, { width: 1440, height: 900 }]) {
    await page.setViewportSize(groesse);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(await axeVerstoesse(page)).toEqual([]);
  }
});

test("Bankabgleich schlägt die Zahlung ans Finanzamt vor", async () => {
  await gehe(page, "/bank");
  const spalten = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
  const tag = dkb(currentDay());
  const lastschrift = [tag, tag, "Gebucht", "Mustermann IT", "Finanzamt Regensburg", "LSt", "Ausgang", "", "-612,00", "", "", ""]
    .map((c) => `"${c}"`)
    .join(";");
  const auszug = `\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${spalten}\n${lastschrift}\n`;
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({ name: "auszug.csv", mimeType: "text/csv", buffer: Buffer.from(auszug) });
  const umsatz = page.locator(".tx-row").filter({ hasText: "Finanzamt Regensburg" });
  await expect(umsatz).toBeVisible();
  await umsatzWaehlen(umsatz);
  // „Direkt buchen“ ist mit der Lohnsteuer aus der Buchung vorbelegt
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await direktBuchen(panel);
  await expect(panel.getByLabel("Buchen als")).toHaveValue("lohnsteuer");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  await gehe(page, "/lohn/buchungen");
  await page.getByRole("link", { name: titel(vormonat) }).click();
  await expect(page.getByRole("region", { name: "Zu zahlen" }).getByRole("row", { name: /Lohnsteuer/ })).toContainText("Bezahlt");
});

test("übernimmt einen DATEV-Buchungsstapel und korrigiert die Buchung", async () => {
  const jahr = heute.getUTCFullYear();
  const monat = `${jahr}${String(heute.getUTCMonth() + 1).padStart(2, "0")}`;
  const kopf = `"EXTF";700;21;"Buchungsstapel";13;${monat}28120000000;;"LO";"";"";1001;12345;${jahr}0101;4;${monat}01;${monat}28;"Lohn";"";1;0;0;"EUR";;"";;;"03";;;"";""`;
  const spalten =
    "Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Buchungstext;KOST1 - Kostenstelle";
  const tag = `28${monat.slice(4)}`;
  const satz = (betrag: string, seite: "S" | "H", konto: string, text: string) => `${betrag};${seite};EUR;${konto};1755;;${tag};"${text}";`;
  const stapel = [
    kopf,
    spalten,
    satz("3000,00", "S", "4120", "Gehälter"),
    satz("60,00", "S", "4949", "Gesundheitskurs"),
    satz("500,00", "H", "1741", "Lohnsteuer"),
    satz("2560,00", "H", "1740", "Auszahlung"),
  ].join("\r\n");
  await gehe(page, "/lohn/buchungen/neu");
  await expect(page.getByText(`Zeilen und Beträge aus ${titel(vormonat)}.`, { exact: false })).toBeVisible();
  await page.getByLabel("Datei des Lohnbüros").setInputFiles({ name: "EXTF_Lohn.csv", mimeType: "text/csv", buffer: Buffer.from(stapel) });
  const dialog = page.getByRole("dialog", { name: "Datei des Lohnbüros übernehmen" });
  await dialog.getByRole("button", { name: "Zeilen übernehmen" }).click();
  const unbekannt = dialog.getByRole("combobox", { name: /4949/ });
  await expect(unbekannt).toBeFocused();
  expect(await axeVerstoesse(page)).toEqual([]);
  await pickOption(unbekannt, "Freiwillige Leistungen, lohnsteuerfrei");
  await dialog.getByRole("button", { name: "Zeilen übernehmen" }).click();
  await expect(page.getByText("Zeilen aus „EXTF_Lohn.csv“ übernommen.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Lohn ${titel(heute)}` })).toBeVisible();
  await expect(page.getByRole("link", { name: "EXTF_Lohn.csv" })).toBeVisible();

  await page.getByRole("link", { name: "Korrigieren" }).click();
  await page.getByLabel("Grund der Korrektur").fill("Lohnsteuer berichtigt");
  await zeile(3).getByLabel("Betrag").fill("510,00");
  await zeile(4).getByLabel("Betrag").fill("2.550,00");
  await page.getByRole("button", { name: "Stornieren und neu buchen" }).click();
  await expect(page.getByText("Ersetzt eine")).toBeVisible();
  await page.getByRole("link", { name: "stornierte Buchung" }).click();
  await expect(page.getByText("Storniert: Lohnsteuer berichtigt")).toBeVisible();
});

test("fragt vor dem Storno nach, wenn die Umsatzsteuer des Monats schon gemeldet ist", async () => {
  const sql = testClient(databaseUrlFuer("lohnbuero"), { max: 1 });
  await sql`insert into vat_returns (year, month, status, sent_at) values (${vormonat.getUTCFullYear()}, ${vormonat.getUTCMonth() + 1}, 'sent', now())`;
  await sql.end();
  await gehe(page, "/lohn/buchungen");
  await page.getByRole("link", { name: titel(vormonat) }).click();
  await page.getByRole("button", { name: "Stornieren" }).click();
  const dialog = page.getByRole("dialog", { name: /stornieren\?/ });
  await dialog.getByLabel("Grund").fill("Abrechnung zurückgezogen");
  await dialog.getByRole("button", { name: "Stornieren" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ist schon gemeldet");
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Trotzdem stornieren" }).click();
  await expect(page.getByText("Storniert: Abrechnung zurückgezogen")).toBeVisible();
});

test("Kategorien mit Erklärung: finden, übernehmen, als Liste laden", async () => {
  await gehe(page, "/dauerbelege/neu");
  const kategorie = page.getByRole("combobox", { name: "Kategorie Position 1" });
  await kategorie.click();
  // Nach einem Update fehlt die alte Datei des Fensters: Die Seite und ihre Eingaben bleiben stehen
  await page.route("**/KategorieFenster*", (route) => route.abort());
  await page.getByRole("button", { name: "Alle Kategorien mit Erklärung" }).click();
  await expect(page.getByText("Die Erklärungen ließen sich nicht laden.")).toBeVisible();
  await page.unroute("**/KategorieFenster*");
  await kategorie.click();
  await page.getByRole("button", { name: "Alle Kategorien mit Erklärung" }).click();
  const fenster = page.getByRole("dialog", { name: "Alle Kategorien" });
  await fenster.getByRole("searchbox", { name: "Kategorien durchsuchen" }).fill("Benzin");
  const tanken = fenster.locator(".kategorie-kopf").filter({ hasText: "Laden, Tanken, Wartung" });
  await tanken.click();
  await expect(tanken).toHaveAttribute("aria-expanded", "true");
  await expect(fenster.getByText("SKR03 4530 · SKR04 6530")).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  await fenster.getByRole("button", { name: /übernehmen$/ }).click();
  await expect(fenster).toBeHidden();
  await expect(kategorie).toHaveValue(/Laden, Tanken, Wartung/);

  // Dieselbe Liste und die leeren Konten unter „Konten“
  await gehe(page, "/konten");
  const heizung = page.getByRole("row", { name: /4230 Heizung/ });
  await expect(heizung).toBeHidden();
  await page.getByLabel("Auch Konten ohne Buchung zeigen").check();
  await expect(heizung).toBeVisible();
  for (const [format, typ] of [
    ["pdf", "application/pdf"],
    ["csv", "text/csv"],
  ] as const) {
    const antwort = await page.request.get(`/api/kategorien/${format}`);
    expect(antwort.status()).toBe(200);
    expect(antwort.headers()["content-type"]).toContain(typ);
  }
});
