import { expect, type Page, test } from "@playwright/test";
import { currentDay } from "./daten.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { monatWaehlen } from "./monat-waehlen.ts";
import { pickOption } from "./pick-option.ts";
import { gehe } from "./warten.ts";

/*
 * Kurzarbeit von der Anzeige bis zum Antrag (docs/lohn-kurzarbeit.md), danach Prüfungen, Unfallversicherung und Ausland.
 * Gerechnet wird in den Tests der Module; alle Daten sind erfunden.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

const [jahr, monat] = currentDay().split("-").map(Number) as [number, number];
const ersterVor = (monate: number) => new Date(Date.UTC(jahr, monat - 1 - monate, 1)).toISOString().slice(0, 10);
const vormonat = ersterVor(1);
const name = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(vormonat));

const go = (path: string) => gehe(page, path);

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

test("Eine Angestellte anlegen", async () => {
  await go("/lohn/mitarbeiter/neu");
  const form = page.getByRole("form", { name: "Stammdaten des Mitarbeiters" });
  await form.getByLabel("Art der Beschäftigung").selectOption("beschaeftigt");
  await form.getByLabel("Vorname").first().fill("Lena");
  await form.getByLabel("Nachname").fill("Sommer");
  await form.getByLabel("Straße und Hausnummer").fill("Lindenweg 4");
  await form.getByLabel("PLZ").fill("80331");
  await form.getByLabel("Ort", { exact: true }).fill("München");
  await form.getByLabel("Geburtsdatum").first().fill("1991-05-12");
  await form.getByLabel("IBAN für die Auszahlung").fill("DE89 3704 0044 0532 0130 00");
  await form.getByLabel("Monatsgehalt brutto in Euro").fill("3.500,00");
  await form.getByLabel("Eintritt", { exact: true }).fill(ersterVor(2));
  for (const tag of ["Mo", "Di", "Mi", "Do", "Fr"]) await form.getByLabel(tag, { exact: true }).fill("8");
  await form.getByLabel("Zusatzbeitrag der Kasse in Prozent").fill("2,90");
  await form.getByLabel("Krankenkasse", { exact: true }).fill("Beispielkasse");
  await form.getByLabel("Betriebsnummer der Krankenkasse").fill("15027365");
  await form.getByLabel("Umlage U1 in Prozent").fill("1,6");
  await form.getByLabel("Umlage U2 in Prozent").fill("0,44");
  await form.getByLabel("Steuer-ID").fill("86095742719");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
});

test("Kurzarbeit einrichten und den Ausfall des Vormonats eintragen", async () => {
  await go("/lohn/kurzarbeit");
  await page.getByRole("button", { name: "Kurzarbeit einrichten" }).click();
  const dialog = page.getByRole("dialog", { name: "Kurzarbeit einrichten" });
  await pickOption(dialog.getByRole("combobox", { name: "Grundlage" }), "Zustimmung jeder einzelnen Person");
  await monatWaehlen(dialog.getByLabel("Erster Monat"), vormonat.slice(0, 7));
  await dialog.getByLabel("Anzeige eingegangen am").fill(vormonat);
  await dialog.getByLabel("Bescheid vom").fill(vormonat);
  await dialog.getByLabel("Kug-Nummer").fill("K12345678");
  await dialog.getByLabel("Arbeitsausfall-Nummer").fill("AA-1");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();

  await go(`/lohn/kurzarbeit?monat=${vormonat.slice(0, 7)}`);
  await page.getByRole("button", { name: "Ausfall eintragen: Lena Sommer" }).click();
  const ausfall = page.getByRole("dialog", { name: `Kurzarbeit ${name}: Lena Sommer` });
  await ausfall.getByRole("button", { name: "Speichern" }).click();
  await expect(ausfall.getByText("Trag die ausgefallenen Stunden ein")).toBeVisible();
  // Mehr als der Monat hat, lehnt der Server mit den Zahlen ab
  await ausfall.getByLabel("Ausgefallene Stunden").fill("300");
  await ausfall.getByRole("button", { name: "Speichern" }).click();
  await expect(ausfall.getByText(/nicht mehr Stunden/)).toBeVisible();
  await ausfall.getByLabel("Ausgefallene Stunden").fill("60");
  await ausfall.getByRole("button", { name: "Speichern" }).click();
  await expect(ausfall).toBeHidden();
  await expect(page.getByRole("region", { name: `Ausfall im ${name}` })).toContainText("60 von");
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Den Monat abrechnen, festschreiben und die Erstattung beantragen", async () => {
  await go(`/lohn?jahr=${Number(vormonat.slice(0, 4))}&monat=${Number(vormonat.slice(5, 7))}`);
  await page
    .getByRole("form", { name: `${name} abrechnen` })
    .getByRole("button", { name: "Monat abrechnen" })
    .click();
  await expect(page.getByText("Ein Entwurf angelegt.")).toBeVisible();
  await page.getByRole("region", { name: "Prüfen und festschreiben" }).getByRole("button", { name: "Entwurf festschreiben" }).click();
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /gegengeprüft/ })
    .check();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText("Eine Abrechnung festgeschrieben und gebucht.")).toBeVisible();

  await go(`/lohn/kurzarbeit?monat=${vormonat.slice(0, 7)}`);
  const antrag = page.getByRole("region", { name: `Antrag für ${name}` });
  await expect(antrag).toContainText(/Offen bis/);
  const csv = await page.request.get((await antrag.getByRole("link", { name: /CSV/ }).getAttribute("href"))!);
  expect(await csv.text()).toContain("K12345678");
  await antrag.getByRole("button", { name: "Als beantragt vermerken" }).click();
  await expect(antrag).toContainText("Beantragt");
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Prüfungen, Unfallversicherung und Ausland öffnen und einen Wohnsitz eintragen", async () => {
  await go("/lohn/pruefung");
  await expect(page.getByRole("region", { name: "Betriebsprüfung der Rentenversicherung" })).toBeVisible();
  await go("/lohn/unfallversicherung");
  await expect(page.getByRole("region", { name: "Berufsgenossenschaft" })).toBeVisible();
  await go("/lohn/ausland");
  await page.getByRole("button", { name: "Eintragen" }).click();
  const dialog = page.getByRole("dialog");
  await pickOption(dialog.getByRole("combobox", { name: "Person" }), "Lena Sommer");
  await pickOption(dialog.getByRole("combobox", { name: "Lohnsteuer" }), "Wohnt im Ausland, Lohnsteuer wie im Inland");
  await dialog.getByLabel("Seit").fill(`${jahr}-${String(monat).padStart(2, "0")}-01`);
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByText("Wähl das Land.")).toBeVisible();
  await pickOption(dialog.getByRole("combobox", { name: "Wohnt in" }), "Frankreich");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Wohnsitz und Bescheinigungen" })).toContainText("Lena Sommer");
});
