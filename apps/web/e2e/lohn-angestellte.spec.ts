import { expect, test, type Page } from "@playwright/test";
import { bestaetigen, durchlaufSeite, einrichten, faktenZeigen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";
import { ANONYMOUS } from "./daten.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { zugangAnlegen } from "./zugaenge.ts";

/**
 * Eine Angestellte vom Einstellen bis zur festgeschriebenen, gebuchten Entgeltabrechnung für Januar 2027 (docs/lohn.md):
 * Stammdaten, Lohnlauf mit Prüfung, gemeinsames Festschreiben, PDF, Buchung, was danach ansteht, Erhöhung mit Beginn.
 * Beträge: 3.500 € in Klasse I, kinderlos, Zusatzbeitrag 2,9 %, ohne Kirche; Lohnsteuer aus dem BMF-Steuerrechner (PAP 2026,
 * der laut BMF vom 04.12.2026 ab Januar 2027 weiter gilt), Beiträge mit den vorläufigen Werten 2027.
 */

test.describe.configure({ mode: "serial" });

const LOHN = "/lohn?jahr=2027&monat=1";
let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);
const pruefen = () => page.getByRole("region", { name: "Prüfen und festschreiben" });

test("Angestellte anlegen: Felder nach Art der Beschäftigung, Fehler am Feld", async () => {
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
  await form.getByLabel("Eintritt", { exact: true }).fill("2027-01-01");
  for (const tag of ["Mo", "Di", "Mi", "Do", "Fr"]) await form.getByLabel(tag, { exact: true }).fill("8");
  await form.getByLabel("Zusatzbeitrag der Kasse in Prozent").fill("2,90");
  await form.getByLabel("Krankenkasse", { exact: true }).fill("Beispielkasse");
  await form.getByLabel("Betriebsnummer der Krankenkasse").fill("15027365");
  await form.getByLabel("Umlage U1 in Prozent").fill("1,6");
  await form.getByLabel("Umlage U2 in Prozent").fill("0,44");
  await expect(form.getByRole("checkbox", { name: /Hat Kinder/ })).not.toBeChecked();
  await form.getByLabel("Steuer-ID").fill("1234");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await expect(form.getByLabel("Steuer-ID")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Steuer-ID").fill("86095742719");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
  await expect(page.getByRole("region", { name: "Mitarbeiter", exact: true }).getByRole("row", { name: /Lena Sommer/ })).toContainText("3.500,00");
});

test("Januar 2027: abrechnen, prüfen, festschreiben und buchen, PDF und was danach ansteht", async () => {
  await go(LOHN);
  const monat = page.getByRole("form", { name: "Januar 2027 abrechnen" });
  await monat.getByLabel("Zahltag").fill("2027-01-29");
  await monat.getByRole("button", { name: "Monat abrechnen" }).click();
  await expect(page.getByText("Ein Entwurf angelegt.")).toBeVisible();

  const lena = page.getByRole("region", { name: "Lena Sommer", exact: true });
  const abrechnung = lena.getByRole("region", { name: /^1\. Abrechnung Stufe C, Zahltag 29\.01\.2027/ });
  await expect(abrechnung.getByRole("row", { name: "Lohnsteuer" })).toContainText("-405,50");
  await expect(abrechnung.getByRole("row", { name: /Auszahlung/ })).toContainText("2.322,75");
  // Offene Rechtslage 2027 steht sichtbar an der Abrechnung
  await expect(
    abrechnung
      .getByRole("note")
      .filter({ hasText: /vorläufig/i })
      .first(),
  ).toBeVisible();

  // Die Prüfung nennt, was fehlt, mit dem Weg zur Stelle; die Betriebsnummer hinterlegt man in den Einstellungen
  await expect(pruefen().getByRole("listitem").filter({ hasText: "Betriebsnummer der Firma fehlt" })).toContainText("Offen");
  await pruefen().getByRole("link", { name: "Einstellungen" }).click();
  await page.waitForURL(/\/einstellungen\?bereich=lohn/);
  await warteAufSeite(page);
  const betrieb = page.getByRole("form", { name: "Lohn", exact: true });
  await betrieb.getByLabel("Betriebsnummer", { exact: true }).fill("1234");
  await betrieb.getByRole("button", { name: "Speichern" }).click();
  await expect(betrieb.getByLabel("Betriebsnummer", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await betrieb.getByLabel("Betriebsnummer", { exact: true }).fill("12345674");
  await pickOption(betrieb.getByRole("combobox", { name: "Wirtschaftszweig" }), "Gaststätten und Beherbergung");
  await betrieb.getByLabel("Lohn abrechnen bis zum").fill("20");
  await betrieb.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Angaben zum Lohn gespeichert.")).toBeVisible();
  await go(LOHN);
  await expect(pruefen().getByText("Betriebsnummer der Firma fehlt")).toHaveCount(0);

  await pruefen().getByRole("button", { name: "Entwurf festschreiben" }).click();
  await faktenZeigen(page, "Abrechnungen", "Brutto", "Arbeitgeber zusätzlich", "Auszahlung");
  // Stufe C: erst nach der Bestätigung, dass jemand gegengeprüft hat
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /gegengeprüft/ })
    .check();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText("Eine Abrechnung festgeschrieben und gebucht.")).toBeVisible();
  await expect(abrechnung.getByText("Festgeschrieben und gebucht", { exact: true })).toBeVisible();

  const pdf = await page.request.get((await abrechnung.getByRole("link", { name: "Entgeltabrechnung (PDF)" }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toContain("Entgeltabrechnung-2027-01-Sommer-Lena");
  expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  const ansteht = page.getByRole("region", { name: "Was jetzt ansteht" });
  await expect(ansteht.getByRole("row", { name: /Löhne überweisen/ })).toContainText("2.322,75");
  await expect(ansteht.getByRole("row", { name: /Beitragsnachweis Beispielkasse abgeben/ })).toContainText("24.01.2027");
  await expect(ansteht.getByRole("row", { name: /Sofortmeldung/ })).toContainText("01.01.2027");
  await expect(ansteht.getByRole("row", { name: /Lohnsteuer Januar 2027 anmelden/ })).toContainText("405,50");

  // Beiträge und Lohnsteuer zum Überweisen: Die IBAN des Finanzamts fehlt noch
  const abgaben = page.getByRole("form", { name: "Beiträge und Lohnsteuer zahlen" });
  const steuer = abgaben.locator(".table-row").filter({ hasText: "Lohnsteuer Januar 2027" });
  await expect(steuer).toContainText("405,50");
  await expect(steuer).toContainText("IBAN fehlt");
  await expect(abgaben.locator(".table-row").filter({ hasText: "Beispielkasse" })).toContainText("27.01.2027");
  const zahlungsliste = await page.request.get((await abgaben.getByRole("link", { name: /^PDF/ }).getAttribute("href"))!);
  expect(zahlungsliste.headers()["content-disposition"]).toContain("Zahlungsliste-2027-01");
  await ohneAxeVerstoesse(page, [LOHN, "/einstellungen?bereich=lohn"], { unten: true });

  await go("/buchungen?jahr=2027&monat=1");
  const zeile = page.getByRole("region", { name: "Buchungen" }).getByRole("row").filter({ hasText: "Lohn Januar 2027 · Lena Sommer" });
  await expect(zeile).toContainText("31.01.");
  // Gehalt 3.500,00 und Anteile des Arbeitgebers mit Umlagen 815,85
  await expect(zeile).toContainText("4.315,85");
});

test("Erhöhung ab April: gilt erst ab dann, der festgeschriebene Januar bleibt", async () => {
  await go("/lohn");
  await page.getByRole("link", { name: "Lena Sommer", exact: true }).first().click();
  await page.waitForURL(/\/lohn\/mitarbeiter\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const adresse = new URL(page.url()).pathname;
  await page.getByLabel("Monatsgehalt brutto in Euro").fill("3.700,00");
  // Vorgeschlagen ist der Monat nach der letzten Abrechnung
  const giltAb = page.getByRole("button", { name: "Gilt ab" });
  await expect(giltAb).toHaveText("Februar 2027");
  await giltAb.click();
  await page.getByRole("dialog", { name: "Monat wählen" }).getByRole("button", { name: "April 2027" }).click();
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Speichern", exact: true }).click());
  const verlauf = page.getByRole("region", { name: "Verlauf der Lohndaten" });
  await expect(verlauf.getByRole("listitem").filter({ hasText: "April 2027" })).toContainText("3.700,00");
  await expect(page.getByLabel("Monatsgehalt brutto in Euro")).toHaveValue("3.500,00");
  await ohneAxeVerstoesse(page, [adresse], { unten: true });

  await go("/lohn?jahr=2027&monat=3");
  await expect(page.getByText(/voraussichtlich 3\.500,00\s€ brutto/)).toBeVisible();
  await go("/lohn?jahr=2027&monat=4");
  await expect(page.getByText(/voraussichtlich 3\.700,00\s€ brutto/)).toBeVisible();
  await go(LOHN);
  await expect(page.getByText("Mit den heutigen Stammdaten käme für diesen Monat etwas anderes heraus.")).toHaveCount(0);
});

test("Bonus im Februar: als Einmalzahlung neben dem Gehalt gerechnet", async () => {
  await go("/lohn?jahr=2027&monat=2");
  const monat = page.getByRole("form", { name: "Februar 2027 abrechnen" });
  await monat.getByLabel("Zahltag").fill("2027-02-26");
  await monat.getByRole("button", { name: "Monat abrechnen" }).click();
  const abrechnung = page.getByRole("region", { name: "Lena Sommer", exact: true }).getByRole("region", { name: /^1\. Abrechnung Stufe C/ });
  await page.getByRole("button", { name: "Bezug oder Abzug hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Bezug oder Abzug" });
  await dialog.getByLabel("Lohnart", { exact: true }).click();
  await page.getByRole("option", { name: "Prämie, Bonus" }).click();
  await dialog.getByLabel("Betrag in Euro").fill("1.000,00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await expect(abrechnung.getByRole("row", { name: /Prämie, Bonus/ })).toContainText("1.000,00");
  await expect(abrechnung.getByRole("row", { name: /^Brutto/ })).toContainText("4.500,00");
  // Rentenversicherung 9,3 %, Kranken 8,75 %, Pflege 2,7 %, Arbeitslosen 1,3 % aus 1.000 €
  await expect(abrechnung.getByRole("row", { name: /^Sozialversicherung/ })).toContainText("-992,25");
  await ohneAxeVerstoesse(page, ["/lohn?jahr=2027&monat=2"], { unten: true });
  expect(pageErrors).toEqual([]);
});

test("Elternzeit: eintragen, Aufgaben des Monats, eine Meldung als nicht nötig vermerken", async () => {
  await go("/sv-meldeportal?jahr=2027&monat=3");
  await page.getByRole("button", { name: "Anlass eintragen" }).click();
  const dialog = page.getByRole("dialog", { name: "Anlass eintragen" });
  await dialog.getByLabel("Anlass", { exact: true }).click();
  await page.getByRole("option", { name: "Elternzeit", exact: true }).click();
  await dialog.getByLabel("Erster Tag").fill("01.03.2027");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  const aufgaben = page.getByRole("region", { name: "Aufgaben im März 2027" });
  await expect(aufgaben.getByRole("link", { name: "Beginn der Elternzeit Lena Sommer (01.03.2027)" })).toBeVisible();

  const karte = page.getByRole("region", { name: "Unterbrechung Lena Sommer (ab 01.03.2027)" });
  await expect(karte.getByRole("button", { name: "Beschäftigungszeit bis: 28.02.2027 kopieren" })).toBeVisible();
  await karte.getByRole("button", { name: "Nicht nötig" }).click();
  const grund = page.getByRole("dialog", { name: /^Nicht nötig/ });
  await grund.getByLabel("Grund").fill("Meldet das Lohnbüro");
  await grund.getByRole("button", { name: "Als nicht nötig vermerken" }).click();
  await expect(karte.getByText(/als nicht nötig vermerkt: Meldet das Lohnbüro/)).toBeVisible();
  await expect(aufgaben.getByRole("listitem").filter({ hasText: "Unterbrechung" })).toContainText("Nicht nötig");
  await ohneAxeVerstoesse(page, ["/sv-meldeportal?jahr=2027&monat=3"], { unten: true });
  expect(pageErrors).toEqual([]);
});

test("Umstieg: Schritt abhaken, früheren Arbeitgeber eintragen, abgerechnete Monate bleiben gesperrt", async () => {
  await go("/lohn");
  await page.getByText("Alle Seiten zum Lohn").click();
  await page.getByRole("link", { name: "Umstieg von einem anderen Programm" }).click();
  await expect(page.getByRole("heading", { name: "Umstieg beim Lohn", level: 1 })).toBeVisible();
  const schritt = page.getByRole("checkbox", { name: /^Unterlagen sichern/ });
  await schritt.click();
  await expect(schritt).toBeChecked();
  await expect(page.getByRole("listitem").filter({ hasText: "Lena Sommer" })).toContainText("Nicht nötig");

  await page.getByRole("listitem").getByRole("link", { name: "Lena Sommer" }).click();
  const vortraege = page.getByRole("region", { name: "Vorträge" });
  await vortraege.getByRole("button", { name: "Früherer Arbeitgeber 2027" }).click();
  const frueher = page.getByRole("dialog", { name: /Früherer Arbeitgeber/ });
  await frueher.getByRole("textbox").first().fill("1.200,00");
  await frueher.getByRole("button", { name: "Speichern" }).click();
  await expect(vortraege.getByRole("listitem")).toContainText("1.200,00");

  // Ein Monat, den OpenBuch schon abgerechnet hat, lässt sich nicht noch einmal vortragen
  await vortraege.getByRole("button", { name: "Werte aus dem bisherigen Programm" }).click();
  const dialog = page.getByRole("dialog", { name: "Werte aus dem bisherigen Programm" });
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByLabel(/^Bruttoarbeitslohn/)).toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel(/^Bruttoarbeitslohn/).fill("3.500,00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByText(/Für Januar 2027 gibt es hier schon eine Abrechnung/)).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await ohneAxeVerstoesse(page, ["/lohn/umstieg"], { unten: true });
  expect(pageErrors).toEqual([]);
});

test("Meine Unterlagen: per Link eingeladen sieht Lena nur ihre fertige Abrechnung", async ({ browser }) => {
  await go("/lohn");
  await page.getByRole("link", { name: "Lena Sommer", exact: true }).first().click();
  const karte = page.getByRole("region", { name: "Meine Unterlagen" });
  await sitzungAuffrischen("lohn-angestellte");
  const bis = karte.getByLabel("Zugriff bis (optional)");
  await bis.fill("31.2.2031");
  await karte.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  await expect(bis).toHaveAttribute("aria-invalid", "true");
  await bis.fill("31.3.2031");
  await karte.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = karte.getByRole("textbox", { name: /^Einladungslink für „Lena Sommer“ · sieht nur die eigenen Unterlagen/ });
  await expect(link).toHaveValue(/\/einladung\//);

  const context = await browser.newContext(ANONYMOUS);
  const lena = await context.newPage();
  await gehe(lena, await link.inputValue());
  await zugangAnlegen(lena, { name: "Lena Sommer", email: "lena.sommer@example.com", password: "mitarbeiter-passwort-e2e" }, "/meine-unterlagen");
  // Der Entwurf für Februar steht nicht da
  const januar = lena.getByRole("region", { name: "Abrechnungen 2027" }).getByRole("row", { name: /Januar 2027/ });
  await expect(januar).toContainText("2.322,75");
  await expect(lena.getByRole("row", { name: /Februar 2027/ })).toHaveCount(0);
  const pfad = await januar.getByRole("link", { name: "Abrechnung Januar 2027 herunterladen" }).getAttribute("href");
  expect((await lena.request.get(pfad!)).headers()["content-disposition"]).toContain("Entgeltabrechnung-2027-01-Sommer-Lena");

  // Im Menü nur das, und alles andere bleibt zu
  const menue = await lena
    .getByRole("navigation", { name: "Hauptnavigation" })
    .locator("a[href^='/']")
    .evaluateAll((alle) => [...new Set(alle.map((a) => new URL((a as HTMLAnchorElement).href).pathname))].sort());
  expect(menue).toEqual(["/benachrichtigungen", "/handy", "/hilfe/meine-unterlagen.html", "/meine-unterlagen", "/zugang"]);
  for (const seite of ["/lohn", "/rechnungen", "/kontakte", "/einstellungen"]) {
    await lena.goto(seite);
    expect(new URL(lena.url()).pathname, seite).toBe("/meine-unterlagen");
  }
  const id = pfad!.match(/[0-9a-f-]{36}/)![0];
  expect((await lena.request.get(`/api/lohn/abrechnung/${id}`)).status()).toBe(403);
  await ohneAxeVerstoesse(lena, ["/meine-unterlagen"], { unten: true });

  // Getrennt ist sofort Schluss, der Zugang selbst bleibt
  await gehe(page, new URL(page.url()).pathname);
  await expect(karte.getByText("lena.sommer@example.com")).toBeVisible();
  await expect(bis).toHaveValue("31.03.2031");
  await karte.getByRole("button", { name: "Trennen" }).click();
  await bestaetigen(page, "Trennen");
  await expect(karte.getByRole("button", { name: "Einladungslink erzeugen" })).toBeVisible();
  expect((await lena.request.get(pfad!)).status()).toBe(404);
  await context.close();
  expect(pageErrors).toEqual([]);
});
