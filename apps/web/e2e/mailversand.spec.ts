import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Nachgebaut, starteAnbieter, TESTCLIENT } from "../src/server/modules/mail/openbuch/test-anbieter.ts";
import { day } from "./daten.ts";
import { type Durchlauf, POSTFACH_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, CUSTOMERS, durchlaufSeite, einrichten, kontaktAnlegen, kundeWaehlen, rechnungFestschreiben } from "./einrichtung.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";

/*
 * E-Mails in eigener Firma, die wirklich hinausgehen, an ein nachgebautes Google: Konto verbinden, Vorlage mit Anhang, Rechnung und Entwurf
 * senden, Gesendetes ansehen, wiederkehrende Rechnung mit eigenem Text, Zugriff entzogen und getrennt. Fehlerfälle der Anmeldung prüft
 * postfach.test.ts, Zeiträume und Platzhalter serien.test.ts.
 */

const DURCHLAUF = "mailversand" satisfies Durchlauf;
const KUNDE = CUSTOMERS[0]!;
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`) });

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
let google: Nachgebaut;
let rechnung: string;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  google = await starteAnbieter({ port: POSTFACH_PORT, adresse: "max@mustermann.example" });
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  await kontaktAnlegen(page, KUNDE);
  await page.getByRole("button", { name: "E-Mail-Adresse hinzufügen" }).click();
  await page.getByLabel("E-Mail-Adresse 1", { exact: true }).fill("buchhaltung@kunde.example");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await expect(page.getByText("Gespeichert").first()).toBeVisible();
});

test.afterAll(async () => {
  await page?.context().close();
  await google?.schliessen();
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const zugang = () => page.getByRole("form", { name: "E-Mail-Versand" });
/** Kopfzeilen und Textteile der zuletzt gesendeten Nachricht; Betreff und Text stehen darin kodiert */
const zuletzt = () => google.gmail.at(-1)!;

async function verbinden() {
  await zugang().getByRole("button", { name: "Mit Google verbinden" }).click();
  await expect(zugang().getByText("Verbunden mit max@mustermann.example")).toBeVisible();
}

test("Google-Konto verbinden und eine Test-Mail senden", async () => {
  await gehe(page, "/einstellungen?bereich=email");
  await zugang().getByLabel("Versandweg").selectOption("google");
  await expect(zugang().getByLabel("Weiterleitungsadresse")).toHaveValue(/^http:\/\/localhost:\d+\/api\/mail\/callback$/);
  await zugang().getByRole("button", { name: "Mit Google verbinden" }).click();
  await expect(zugang().getByLabel("Client-ID")).toBeFocused();
  expect(await axeVerstoesse(page)).toEqual([]);
  await zugang().getByLabel("Client-ID").fill(TESTCLIENT.clientId);
  await zugang().getByLabel("Clientschlüssel").fill(TESTCLIENT.clientSecret);
  await sitzungAuffrischen(DURCHLAUF);
  await verbinden();
  await expect(zugang().getByLabel("Absender", { exact: true })).toHaveValue("max@mustermann.example");
  await zugang().getByRole("button", { name: "Test-Mail senden" }).click();
  await expect(zugang().getByRole("status")).toHaveText("Test-Mail an max@mustermann.example gesendet.");
  expect(zuletzt()).toContain("To: max@mustermann.example");
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Vorlage mit Anhang: Vorschau, dann geht er mit der Rechnung hinaus und lässt sich ansehen", async () => {
  test.setTimeout(120_000);
  const karte = page.locator("section", { has: page.locator("#mail-templates-heading") });
  await karte.getByLabel("Anhänge der Vorlage").setInputFiles(pdf("AGB.pdf"));
  await expect(karte.getByRole("link", { name: /AGB\.pdf/ })).toBeVisible();
  await karte.getByRole("button", { name: "Vorschau" }).click();
  const vorschau = page.getByRole("dialog", { name: "Vorschau der E-Mail" });
  await expect(vorschau).toContainText("anbei erhalten Sie unsere Rechnung");
  await vorschau.getByRole("button", { name: "Schließen" }).click();

  await rechnungFestschreiben(page, { customer: `${KUNDE.name} · ${KUNDE.city}`, date: day(0), lines: [["Wartung", "1", "500,00"]], gross: "595,00" });
  rechnung = new URL(page.url()).pathname;
  const mails = page.getByRole("region", { name: "Versand" });
  await mails.getByRole("button", { name: "Rechnung senden" }).click();
  const formular = mails.getByRole("form");
  await expect(formular.getByLabel("An", { exact: true })).toHaveValue("buchhaltung@kunde.example");
  await expect(formular.getByRole("checkbox", { name: /AGB\.pdf/ })).toBeChecked();
  await formular.getByLabel("Betreff", { exact: true }).fill("Wartung im Kran 3");
  expect(await axeVerstoesse(page)).toEqual([]);
  await formular.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(mails.getByRole("status")).toHaveText("An buchhaltung@kunde.example gesendet.");
  expect(zuletzt()).toContain("To: buchhaltung@kunde.example");
  expect(zuletzt()).toContain("Subject: Wartung im Kran 3");
  expect(zuletzt()).toContain("filename=AGB.pdf");
  await ansehen(mails, "Wartung im Kran 3", "AGB.pdf");
});

async function ansehen(mails: Locator, betreff: string, datei: string) {
  await mails.getByRole("button", { name: `E-Mail „${betreff}“ ansehen` }).click();
  const dialog = page.getByRole("dialog", { name: betreff });
  await expect(dialog.getByRole("link", { name: new RegExp(datei) })).toBeVisible();
  await dialog.getByRole("button", { name: "Schließen" }).click();
}

test("Den Entwurf eines Angebots zur Durchsicht senden", async () => {
  await gehe(page, "/angebote/neu");
  await kundeWaehlen(page, `${KUNDE.name} · ${KUNDE.city}`);
  await page.getByLabel("Bezeichnung").fill("Wartung");
  await page.getByLabel(/^Einzelpreis/).fill("500,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  const mails = page.getByRole("region", { name: "Per E-Mail" });
  await mails.getByRole("button", { name: "Entwurf senden" }).click();
  await mails.getByLabel("An", { exact: true }).fill("einkauf@kunde.example");
  await mails.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(mails.getByRole("button", { name: /ansehen/ })).toBeVisible();
  expect(zuletzt()).toContain("To: einkauf@kunde.example");
});

test("Der Verlauf des Kunden nennt die E-Mails mit ihren Dateien", async () => {
  await gehe(page, "/kontakte");
  await page.getByRole("link", { name: KUNDE.name }).first().click();
  const verlauf = page.getByRole("listitem").filter({ hasText: "Rechnung per E-Mail" });
  const datei = verlauf.getByRole("list", { name: "Anhänge" }).getByRole("link", { name: /AGB\.pdf/ });
  await expect(datei).toBeVisible();
  const antwort = await page.request.get((await datei.getAttribute("href"))!);
  expect(antwort.headers()["content-type"]).toBe("application/pdf");
  await expect(page.getByText("Entwurf per E-Mail")).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Aus der Rechnung wird eine wiederkehrende, die sich am Termin mit eigenem Text versendet", async () => {
  test.setTimeout(120_000);
  await gehe(page, rechnung);
  await page.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Als wiederkehrende Rechnung" }).click();
  await page.waitForURL(/wiederkehrend\/neu\?rechnung=/);
  await expect(page.getByLabel("Name der Vorlage")).toHaveValue("Wartung");
  await page.getByLabel("Nächste Rechnung am").fill(day(0));
  await page.getByLabel("Leistungszeitraum").click();
  await page.getByRole("option", { name: /^Ab dem Rechnungstag/ }).click();
  await page.getByRole("region", { name: "Am Termin" }).locator("summary").click();
  await page.getByRole("combobox", { name: "Neue Rechnung" }).click();
  await page.getByRole("option", { name: /per E-Mail senden/ }).click();
  await page.getByRole("combobox", { name: "Text der E-Mail" }).click();
  await page.getByRole("option", { name: /^Eigener Text/ }).click();
  const betreff = page.getByRole("combobox", { name: "Betreff" });
  await expect(betreff).toHaveValue(/\{nummer\}/);
  await betreff.fill("Wartung {jahr} {stufe}");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await expect(page.getByText("{stufe} gibt es in der E-Mail nicht.")).toBeVisible();
  await betreff.fill("Wartung {jahr}");
  await page.getByRole("button", { name: "Vorschau der E-Mail" }).click();
  const vorschau = page.getByRole("dialog", { name: "E-Mail zur nächsten Rechnung" });
  await expect(vorschau).toContainText(`Wartung ${day(0).slice(0, 4)}`);
  await vorschau.getByRole("button", { name: "Schließen" }).click();
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await page.waitForURL(/wiederkehrend\/[0-9a-f-]{36}$/);

  await gehe(page, "/rechnungen/wiederkehrend");
  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("jährlich");
  await expect(page.getByText("Keine Vorlage passt zu „jährlich“.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("595,00");
  await expect(page.getByRole("link", { name: /^Wartung/ })).toBeVisible();
  await page.getByRole("button", { name: "1 fällige jetzt anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 Rechnung angelegt, 1 festgeschrieben." })).toBeVisible();
  expect(zuletzt()).toContain(`Subject: Wartung ${day(0).slice(0, 4)}`);
});

test("Entzogenen Zugriff melden, neu verbinden und trennen", async () => {
  google.stoerung.entzogen = true;
  await gehe(page, "/einstellungen?bereich=email");
  await zugang().getByRole("button", { name: "Test-Mail senden" }).click();
  await expect(
    zugang()
      .getByText(/Google hat den Zugriff auf max@mustermann\.example beendet/)
      .first(),
  ).toBeVisible();
  google.stoerung.entzogen = false;
  await sitzungAuffrischen(DURCHLAUF);
  await verbinden();
  await zugang().getByRole("button", { name: "Verbindung trennen" }).click();
  await bestaetigen(page, "Verbindung trennen");
  await expect(zugang().getByRole("status")).toHaveText("Verbindung getrennt.");
  expect(google.widerrufen).toHaveLength(1);
  await gehe(page, rechnung);
  await expect(page.getByRole("region", { name: "Versand" })).toContainText("Rechnung an buchhaltung@kunde.example");
});
