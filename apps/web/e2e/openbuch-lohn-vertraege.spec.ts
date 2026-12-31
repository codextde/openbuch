import { expect, type Locator, type Page, test } from "@playwright/test";
import { currentDay } from "./daten.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Lohn mit Verträgen und besonderen Gruppen: Betriebsrente (docs/lohn-betriebsrente.md), Versorgungswerk und Ausbildung
 * (docs/lohn-besondere-gruppen.md), Pfändung (docs/lohn-pfaendung.md) vom Eintragen bis zu den Zahlungen an Dritte. Gerechnet wird
 * in den Tests der Module; alle Daten sind erfunden.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

const [jahr, monat] = currentDay().split("-").map(Number) as [number, number];
const vormonat = new Date(Date.UTC(jahr, monat - 2, 1));
const erster = vormonat.toISOString().slice(0, 10);
const vormonatName = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(vormonat);
const vormonatSeite = `/lohn?jahr=${vormonat.getUTCFullYear()}&monat=${vormonat.getUTCMonth() + 1}`;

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

async function neuePerson(art: string, p: { vorname: string; nachname: string; geburtsdatum: string; gehalt: string; steuerId: string }): Promise<Locator> {
  await gehe(page, "/lohn/mitarbeiter/neu");
  const form = page.getByRole("form", { name: "Stammdaten des Mitarbeiters" });
  await form.getByLabel("Art der Beschäftigung").selectOption(art);
  await form.getByLabel("Vorname").first().fill(p.vorname);
  await form.getByLabel("Nachname").fill(p.nachname);
  await form.getByLabel("Straße und Hausnummer").fill("Lindenweg 4");
  await form.getByLabel("PLZ").fill("80331");
  await form.getByLabel("Ort", { exact: true }).fill("München");
  await form.getByLabel("Geburtsdatum").first().fill(p.geburtsdatum);
  await form.getByLabel("IBAN für die Auszahlung").fill("DE89 3704 0044 0532 0130 00");
  await form.getByLabel("Monatsgehalt brutto in Euro").fill(p.gehalt);
  await form.getByLabel("Eintritt", { exact: true }).fill(erster);
  await form.getByLabel("Steuer-ID").fill(p.steuerId);
  return form;
}

async function anlegen(form: Locator) {
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
}

test("Ärztin mit Versorgungswerk und Betriebsrente anlegen", async () => {
  const form = await neuePerson("beschaeftigt", {
    vorname: "Clara",
    nachname: "Wolff",
    geburtsdatum: "1988-03-14",
    gehalt: "5.000,00",
    steuerId: "86095742719",
  });
  await form.getByLabel("Zusatzbeitrag der Kasse in Prozent").fill("2,90");
  await form.getByLabel("Krankenkasse", { exact: true }).fill("Beispielkasse");
  await form.getByLabel("Betriebsnummer der Krankenkasse").fill("15027365");
  await form.getByLabel("Umlage U2 in Prozent").fill("0,44");
  await expect(form.getByText("Leer gilt 1111: in allen Zweigen versicherungspflichtig")).toBeVisible();
  await form.getByRole("checkbox", { name: /^Für ein Versorgungswerk/ }).check();
  await expect(form.getByText(/^Leer gilt 1011: für ein Versorgungswerk/)).toBeVisible();
  const werk = form.getByRole("group", { name: "Versorgungswerk" });
  await werk.getByLabel("Versorgungswerk", { exact: true }).fill("Ärzteversorgung Muster");
  await werk.getByLabel("Mitgliedsnummer").fill("M 4711");
  await form.getByRole("button", { name: "Vertrag zur Betriebsrente hinzufügen" }).click();
  await form.getByLabel("Versicherung oder Kasse").fill("Muster Leben");
  const vertrag = form.getByRole("group", { name: "Muster Leben" });
  await vertrag.getByLabel("Erster Beitrag").fill(erster);
  await vertrag.getByLabel("Umwandlung aus dem Lohn in Euro").fill("200,00");
  await vertrag.getByLabel("Umwandlung aus dem Lohn in Euro").blur();
  await expect(vertrag.getByText(/^An Muster Leben gehen 230,00\s€ je Beitrag/)).toBeVisible();

  // Ohne IBAN gibt es keine Überweisung; die Meldung steht am Feld
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await expect(werk.getByLabel("IBAN des Versorgungswerks")).toHaveAttribute("aria-invalid", "true");
  await werk.getByLabel("IBAN des Versorgungswerks").fill("DE02 1203 0000 0000 2020 51");
  expect(await axeVerstoesse(page)).toEqual([]);
  await anlegen(form);
});

test("Auszubildenden anlegen und eine Pfändung mit festem Betrag eintragen", async () => {
  const form = await neuePerson("azubi", {
    vorname: "Jonas",
    nachname: "Lehmann",
    geburtsdatum: "2006-09-02",
    gehalt: "1.100,00",
    steuerId: "47291830467",
  });
  await form.getByRole("combobox", { name: "Krankenkasse", exact: true }).click();
  await page.getByRole("option", { name: "Beispielkasse", exact: true }).click();
  await expect(form.getByText(/^Leer gilt 102$/)).toBeVisible();
  await expect(form.getByText(/Übergangsbereich bis/)).toBeHidden();
  await anlegen(form);
  await page.getByRole("link", { name: "Jonas Lehmann", exact: true }).first().click();
  await page.getByRole("button", { name: "Pfändung eintragen" }).click();
  const dialog = page.getByRole("dialog", { name: "Pfändung" });
  await dialog.getByLabel("Gläubiger").fill("Muster Inkasso");
  await dialog.getByLabel("Zugestellt am").fill(erster);
  await dialog.getByLabel("Erster Lohn").click();
  const monate = page.getByRole("dialog", { name: "Monat wählen" });
  if (vormonat.getUTCFullYear() < jahr) await monate.getByRole("button", { name: "Vorheriges Jahr" }).click();
  await monate.getByRole("button", { name: vormonatName }).click();
  // Auch bei Unterhalt zählen die Unterhaltspflichten: Der Person bleibt höchstens, was die Tabelle lässt
  await dialog.getByLabel("Art", { exact: true }).selectOption("unterhalt");
  await expect(dialog.getByLabel("Freibetrag laut Beschluss in Euro")).toBeVisible();
  await expect(dialog.getByLabel("Unterhaltspflichten")).toBeVisible();
  await dialog.getByLabel("Art", { exact: true }).selectOption("pfaendung");
  await dialog.getByRole("heading", { name: "Zahlung und Sonderfälle" }).click();
  await dialog.getByLabel(/^Fester Betrag im Monat/).fill("40,00");
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Pfändungen" })).toContainText("Muster Inkasso");

  // Mit einer Pfändung lässt sich ein Bezug als unpfändbar kennzeichnen, ein Abschlag nicht
  await page.getByRole("button", { name: "Bezug oder Abzug hinzufügen" }).click();
  const bezug = page.getByRole("dialog", { name: "Bezug oder Abzug" });
  const lohnart = async (name: RegExp) => {
    await bezug.getByLabel("Lohnart", { exact: true }).click();
    await page.getByRole("option", { name }).click();
  };
  await lohnart(/^Zulage/);
  await expect(bezug.getByRole("checkbox", { name: "Unpfändbar" })).not.toBeChecked();
  expect(await axeVerstoesse(page)).toEqual([]);
  await lohnart(/^Abschlag/);
  await expect(bezug.getByRole("checkbox", { name: "Unpfändbar" })).toBeHidden();
  await bezug.getByRole("button", { name: "Abbrechen" }).click();
});

test("Monat abrechnen, festschreiben und die Zahlungen an Dritte sehen", async () => {
  await gehe(page, vormonatSeite);
  await page
    .getByRole("form", { name: `${vormonatName} abrechnen` })
    .getByRole("button", { name: "Monat abrechnen" })
    .click();
  await expect(page.getByText("2 Entwürfe angelegt.")).toBeVisible();
  const zeile = (name: string, posten: RegExp) => page.getByRole("region", { name, exact: true }).getByRole("row", { name: posten });
  // 9,3 % von 4.800 € zahlt der Betrieb als Zuschuss, dasselbe geht aus dem Netto; überwiesen wird beides zusammen
  await expect(zeile("Clara Wolff", /^Zuschuss zum Versorgungswerk/)).toContainText("446,40");
  await expect(zeile("Clara Wolff", /^Beitrag an Ärzteversorgung Muster/)).toContainText("892,80");
  // 1.100 € ohne Übergangsbereich: 21,15 % und der Zuschlag für Kinderlose erst ab 23
  await expect(zeile("Jonas Lehmann", /^Sozialversicherung/)).toContainText("232,65");

  await page
    .getByRole("region", { name: "Prüfen und festschreiben" })
    .getByRole("button", { name: /festschreiben$/ })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /gegengeprüft/ })
    .check();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/2 Abrechnungen festgeschrieben und gebucht/)).toBeVisible();

  const zahlungen = page.getByRole("form", { name: "Beiträge, Lohnsteuer und Zahlungen an Dritte" });
  await expect(zahlungen).toContainText("Versorgungswerk Clara Wolff");
  await expect(zahlungen).toContainText("Betriebsrente Clara Wolff");
  await expect(zahlungen).toContainText("Muster Inkasso");
  await ohneAxeVerstoesse(page, [vormonatSeite], { unten: true });
});
