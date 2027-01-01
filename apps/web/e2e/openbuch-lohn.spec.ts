import { addDays } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { currentDay } from "./daten.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/*
 * Lohn in OpenBuch rund um den Monatslauf: krank melden und die Krankmeldung abfragen (docs/lohn-krankmeldung.md),
 * Personalakte (docs/lohn-personalakte.md), einen festgeschriebenen Monat korrigieren (docs/lohn-korrektur.md) und die
 * Arbeitsbescheinigung nach dem Austritt. Gerechnet wird in den Tests der Module; alle Daten sind erfunden.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

const heute = currentDay();
const [jahr, monat] = heute.split("-").map(Number) as [number, number];
const ersterVor = (monate: number) => new Date(Date.UTC(jahr, monat - 1 - monate, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monatsname = (erster: Date) => new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(erster);
const deutsch = (tag: string) => tag.split("-").reverse().join(".");
// Nicht `day`: Das rechnet am Jahresanfang ab dem 20. Dezember, die Krankheit wäre dann länger als die Lohnfortzahlung
const krankSeit = addDays(heute, -20);
const [krankJahr, krankMonat] = krankSeit.split("-").map(Number) as [number, number];
/*
 * Zwei festgeschriebene Monate, damit der Ablauf an jedem Tag des Jahres stimmt: Die Verdienstbescheinigung braucht den Monat vor
 * der Krankheit. Korrigiert wird der laufende: Der Vormonat liegt im Januar in einem Jahr, dessen Lohnsteuer OpenBuch nicht mehr ändert
 */
const vorKrankheit = new Date(Date.UTC(krankJahr, krankMonat - 2, 1));
const laufend = ersterVor(0);
const letzterTag = iso(new Date(Date.UTC(jahr, monat, 0)));
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n${name}\n%%EOF`) });
let person = "";

const go = (path: string) => gehe(page, path);
const monatSeite = (erster: Date) => `/lohn?jahr=${erster.getUTCFullYear()}&monat=${erster.getUTCMonth() + 1}`;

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

test("Lohn einrichten: was fehlt, und eine Vorlage als PDF", async () => {
  await go("/lohn/einrichten");
  await expect(page.getByRole("listitem").filter({ hasText: "Acht Ziffern" })).toContainText("Offen");
  const vorlage = await page.request.get("/api/lohn/vorlage/personalbogen");
  expect(vorlage.headers()["content-type"]).toBe("application/pdf");
  expect((await page.request.get("/api/lohn/vorlage/gibt-es-nicht")).status()).toBe(404);
});

test("Eine Angestellte mit zwei festgeschriebenen Monaten", async () => {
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
  await form.getByLabel("Eintritt", { exact: true }).fill(iso(new Date(Date.UTC(krankJahr, krankMonat - 3, 1))));
  for (const tag of ["Mo", "Di", "Mi", "Do", "Fr"]) await form.getByLabel(tag, { exact: true }).fill("8");
  await form.getByLabel("Zusatzbeitrag der Kasse in Prozent").fill("2,90");
  await form.getByLabel("Krankenkasse", { exact: true }).fill("Beispielkasse");
  await form.getByLabel("Betriebsnummer der Krankenkasse").fill("15027365");
  await form.getByLabel("Umlage U1 in Prozent").fill("1,6");
  await form.getByLabel("Umlage U2 in Prozent").fill("0,44");
  await form.getByLabel("Steuer-ID").fill("86095742719");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
  const adresse = await page.getByRole("link", { name: "Lena Sommer", exact: true }).first().getAttribute("href");
  person = adresse!.split("/").at(-1)!;

  for (const erster of [vorKrankheit, laufend]) {
    await go(monatSeite(erster));
    const lauf = page.getByRole("form", { name: `${monatsname(erster)} abrechnen` });
    await lauf.getByRole("button", { name: "Monat abrechnen" }).click();
    await expect(page.getByText("Ein Entwurf angelegt.")).toBeVisible();
    await page.getByRole("region", { name: "Prüfen und festschreiben" }).getByRole("button", { name: "Entwurf festschreiben" }).click();
    await page
      .getByRole("dialog")
      .getByRole("checkbox", { name: /gegengeprüft/ })
      .check();
    await bestaetigen(page, "Festschreiben");
    await expect(page.getByText("Eine Abrechnung festgeschrieben und gebucht.")).toBeVisible();
  }
});

test("Krank melden, an die Abfrage erinnert werden, die Antwort mit Protokoll eintragen", async () => {
  await go("/lohn/abwesenheiten");
  await page.getByRole("button", { name: "Abwesenheit eintragen" }).click();
  const eintragen = page.getByRole("dialog", { name: "Abwesenheit eintragen" });
  await eintragen.getByLabel("Grund").selectOption("krank");
  await eintragen.getByLabel("Erster Tag").fill(krankSeit);
  await eintragen.getByRole("button", { name: "Speichern" }).click();
  await expect(eintragen).toBeHidden();
  const aufgabe = page.getByRole("region", { name: "Zu erledigen" }).getByRole("listitem").filter({ hasText: "lässt sich jetzt abfragen" });
  await expect(aufgabe).toContainText(`Lena Sommer: Krank seit ${deutsch(krankSeit)}.`);
  await aufgabe.getByRole("link", { name: /^Öffnen/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Krank seit ${deutsch(krankSeit)}` })).toBeVisible();

  await page.getByRole("button", { name: "Krankmeldung eintragen" }).click();
  const antwort = page.getByRole("dialog", { name: "Krankmeldung eintragen" });
  await antwort.getByRole("button", { name: "Speichern" }).click();
  await expect(antwort.getByLabel("bis", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await antwort.getByLabel("bis", { exact: true }).fill(addDays(heute, 3));
  await antwort.locator('input[type="file"]').setInputFiles(pdf("eau-protokoll.pdf"));
  await antwort.getByRole("button", { name: "Speichern" }).click();
  await expect(antwort).toBeHidden();
  const karte = page.getByRole("region", { name: "Krankmeldung", exact: true });
  await expect(karte.getByText("Liegt vor").first()).toBeVisible();
  await expect(karte.getByRole("link", { name: /eau-protokoll\.pdf/ })).toBeVisible();
  // Die Werte für das Krankengeld kommen aus dem festgeschriebenen Monat davor
  const verdienst = page.getByRole("region", { name: "Verdienstbescheinigung für Krankengeld" });
  await expect(verdienst.getByRole("heading", { name: monatsname(vorKrankheit) })).toBeVisible();
  await expect(verdienst.getByRole("button", { name: "Brutto, laufend: 3500,00 kopieren", exact: true })).toBeVisible();
  const krankheit = new URL(page.url()).pathname;
  const blatt = await page.request.get(`/api${krankheit}/verdienst`);
  expect(blatt.headers()["content-type"]).toBe("application/pdf");
  await ohneAxeVerstoesse(page, ["/lohn/abwesenheiten", `/lohn/abwesenheiten/${person}`, krankheit], { unten: true });
});

test("Lohnfortzahlung von der Krankenkasse zurückholen", async () => {
  const tag = (n: number) => iso(new Date(Date.UTC(vorKrankheit.getUTCFullYear(), vorKrankheit.getUTCMonth(), n)));
  await go(`/lohn/abwesenheiten/${person}`);
  await page.getByRole("button", { name: "Abwesenheit eintragen" }).click();
  const eintragen = page.getByRole("dialog", { name: "Abwesenheit eintragen" });
  await eintragen.getByLabel("Grund").selectOption("krank");
  await eintragen.getByLabel("Erster Tag").fill(tag(6));
  await eintragen.getByLabel(/^Letzter Tag/).fill(tag(8));
  await eintragen.getByRole("button", { name: "Speichern" }).click();
  await expect(eintragen).toBeHidden();

  await go("/lohn/erstattungen");
  await page
    .getByRole("row")
    .filter({ hasText: `${deutsch(tag(6))} bis ${deutsch(tag(8))}` })
    .getByRole("link", { name: monatsname(vorKrankheit) })
    .click();
  const betrag = page.getByRole("region", { name: "Was du zurückbekommst" });
  await betrag.getByLabel("Weitergezahlter Lohn (brutto)").fill("300,00");
  await betrag.getByLabel("Erstattungssatz in Prozent").fill("70");
  await expect(betrag.getByRole("row", { name: "Erstattung 70,00 % 210,00 €" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Erstattungsbetrag: 210,00 kopieren", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Antrag vermerken" }).click();
  await expect(page.getByText("Beispielkasse schuldet dir 210,00 €.")).toBeVisible();
  const { pathname, search } = new URL(page.url());
  expect((await page.request.get(`/api/lohn/erstattung/${pathname.split("/").at(-1)}/${search.slice(-7)}`)).headers()["content-type"]).toBe("application/pdf");
  await ohneAxeVerstoesse(page, ["/lohn/erstattungen", `${pathname}${search}`], { unten: true });
});

test("Personalakte: ablegen, finden, Zugriffe sehen, Papierkorb und ZIP", async () => {
  const seite = `/lohn/personalakte?person=${person}`;
  await go("/lohn/personalakte");
  await expect(page.getByRole("region", { name: "Fehlende Unterlagen" })).toContainText("Arbeitsvertrag, Personalfragebogen");
  await page.getByRole("link", { name: /^Öffnen ?: Akte von Lena Sommer/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lena Sommer" })).toBeVisible();

  await page.getByRole("button", { name: /^Ablegen ?: Arbeitsvertrag$/ }).click();
  const dialog = page.getByRole("dialog", { name: "Dokumente ablegen" });
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect(dialog.getByText("Wähl mindestens eine Datei.")).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles([pdf("vertrag.pdf"), pdf("anlage.pdf")]);
  await dialog.getByLabel("Datum").fill(iso(ersterVor(3)));
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect(page.getByText("2 Dokumente abgelegt.")).toBeVisible();
  const dokumente = page.getByRole("region", { name: "Dokumente", exact: true });
  await expect(dokumente.getByRole("row", { name: /Arbeitsvertrag/ })).toHaveCount(2);
  await expect(dokumente.getByRole("row", { name: /Krankmeldung/ })).toHaveCount(1);
  await expect(dokumente.getByRole("row", { name: /Entgeltabrechnung/ })).toHaveCount(2);

  await page.getByRole("button", { name: /^Fehlt bewusst ?: Personalfragebogen$/ }).click();
  const warum = page.getByRole("dialog", { name: "Personalfragebogen fehlt bewusst" });
  await warum.getByLabel("Warum?").fill("liegt beim Lohnbüro");
  await warum.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Fehlt bewusst: liegt beim Lohnbüro")).toBeVisible();

  const vertrag = await dokumente
    .getByRole("row", { name: /Arbeitsvertrag/ })
    .first()
    .getByRole("link", { name: /^Arbeitsvertrag/ })
    .getAttribute("href");
  expect((await page.request.get(`${vertrag}?download`)).headers()["content-disposition"]).toContain("Arb-Vertrag-1-Sommer_Lena");
  await go(seite);
  await expect(page.getByRole("region", { name: "Zugriffe auf diese Akte" })).toContainText(`Arbeitsvertrag ${deutsch(iso(ersterVor(3)))} heruntergeladen`);

  await pickOption(page.getByRole("search").getByRole("combobox", { name: "Art" }), "Einstellung und Vertrag");
  await expect(page.getByText("2 Dokumente", { exact: true })).toBeVisible();
  const zip = await page.request.get((await page.getByRole("link", { name: "Als ZIP herunterladen (2)" }).getAttribute("href"))!);
  expect((await zip.body()).subarray(0, 2).toString("latin1")).toBe("PK");

  await dokumente
    .getByRole("button", { name: /^Aktionen: Arbeitsvertrag/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "In den Papierkorb" }).click();
  await expect(page.getByText("Dokument in den Papierkorb gelegt.")).toBeVisible();
  await page.getByRole("link", { name: "Papierkorb (1)" }).click();
  const papierkorb = page.getByRole("region", { name: "Papierkorb", exact: true });
  await papierkorb.getByRole("button", { name: /^Aktionen: Arbeitsvertrag/ }).click();
  await page.getByRole("menuitem", { name: "Endgültig löschen …" }).click();
  const loeschen = page.getByRole("dialog", { name: /endgültig löschen\?$/ });
  await expect(loeschen).toContainText("Die Aufbewahrung läuft noch.");
  await loeschen.getByLabel("Grund").fill("falsche Datei");
  await loeschen.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page.getByText("Arbeitsvertrag von Lena Sommer gelöscht.")).toBeVisible();
  await ohneAxeVerstoesse(page, [seite, "/lohn/personalakte"]);
});

test("Festgeschriebenen Monat korrigieren: alt, neu und Unterschied, dann die Folgen", async () => {
  await go(monatSeite(laufend));
  const karte = page.getByRole("region", { name: "Lena Sommer", exact: true });
  const korrektur = await karte.getByRole("link", { name: /^Korrigieren/ }).getAttribute("href");
  await ohneAxeVerstoesse(page, [korrektur!], { unten: true });
  await page.getByRole("form", { name: "Entgelt ändern" }).getByLabel("Anderes Entgelt nur für diesen Monat").fill("3.700,00");
  await page.getByRole("form", { name: "Entgelt ändern" }).getByRole("button").click();
  await expect(page.getByRole("region", { name: "Alt und neu" }).getByRole("row", { name: /^Brutto/ })).toContainText("+200,00");
  await page.getByLabel("Grund der Korrektur").fill("Erhöhung war vereinbart");
  // Eine Zahlung zum alten Betrag kennt OpenBuch nicht und fragt nach
  await page.getByRole("button", { name: "Korrektur festschreiben" }).click();
  await expect(page.getByText("Sag dazu, ob der alte Betrag schon bezahlt ist.")).toBeVisible();
  await page.getByRole("radio", { name: "Noch nicht bezahlt" }).check();
  await page.getByRole("checkbox", { name: /gegengeprüft/ }).check();
  await page.getByRole("button", { name: "Korrektur festschreiben" }).click();
  await bestaetigen(page, "Korrektur festschreiben");
  await page.waitForURL(/\/lohn\/korrekturen$/);
  await expect(page.getByRole("main")).toContainText("Erhöhung war vereinbart");
});

test("Kurzfristig Beschäftigter: Grenze im Jahr, weitere Beschäftigung, keine Beiträge", async () => {
  const zweiMonate = iso(new Date(Date.UTC(jahr, monat + 1, 0)));
  await go("/lohn/mitarbeiter/neu");
  const form = page.getByRole("form", { name: "Stammdaten des Mitarbeiters" });
  await form.getByLabel("Art der Beschäftigung").selectOption("kurzfristig");
  await form.getByLabel("Vorname").first().fill("Emil");
  await form.getByLabel("Nachname").fill("Ernte");
  await form.getByLabel("Straße und Hausnummer").fill("Feldweg 2");
  await form.getByLabel("PLZ").fill("80331");
  await form.getByLabel("Ort", { exact: true }).fill("München");
  await form.getByLabel("Geburtsdatum").first().fill("2004-08-01");
  await form.getByLabel("IBAN für die Auszahlung").fill("DE89 3704 0044 0532 0130 00");
  await form.getByLabel("Monatsgehalt brutto in Euro").fill("1.800,00");
  await form.getByLabel("Eintritt", { exact: true }).fill(iso(laufend));
  await form.getByLabel("Vereinbartes Ende").fill(zweiMonate);
  await expect(form.getByText(/Kalendertage.*innerhalb der Grenze \(/)).toBeVisible();
  await form.getByRole("radio", { name: /^Nein, etwa Schüler/ }).check();
  await form.getByRole("button", { name: "Weitere Beschäftigung hinzufügen" }).click();
  const job = form.getByRole("group", { name: "Weitere Beschäftigung 1" });
  await job.getByLabel("Anderer Arbeitgeber").fill("Obsthof Beispiel");
  expect(await axeVerstoesse(page)).toEqual([]);
  await form.getByRole("button", { name: "Entfernen Obsthof Beispiel" }).click();
  await form.getByLabel("Steuer-ID").fill("47291830467");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
  await page.getByRole("button", { name: "Monat abrechnen" }).click();
  const abrechnung = page.getByRole("region", { name: "Emil Ernte", exact: true }).getByRole("region", { name: /^1\. Abrechnung/ });
  await expect(abrechnung.getByRole("row", { name: /^Brutto/ })).toContainText("1.800,00");
  await expect(abrechnung.getByRole("row", { name: /^Sozialversicherung/ })).toContainText("0,00");
});

test("Arbeitsbescheinigung nach dem Austritt", async () => {
  await go(`/lohn/arbeitsbescheinigung/${person}`);
  await expect(page.getByText("Die Arbeitsbescheinigung gibt es zum Ende der Beschäftigung.")).toBeVisible();
  await go(`/lohn/mitarbeiter/${person}`);
  await page.getByRole("button", { name: "Weitere Aktionen für Lena Sommer" }).click();
  await page.getByRole("menuitem", { name: "Beschäftigung beenden" }).click();
  const ende = page.getByRole("dialog", { name: "Beschäftigung von Lena Sommer beenden" });
  await ende.getByLabel("Letzter Tag").fill(letzterTag);
  await ende.getByRole("button", { name: "Ende eintragen" }).click();
  await expect(ende).toBeHidden();
  await page.getByRole("link", { name: "Arbeitsbescheinigung" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Arbeitsbescheinigung" })).toBeVisible();
  await warteAufSeite(page);
  await expect(page.getByRole("region", { name: "Lohn je Monat" }).getByRole("row", { name: new RegExp(monatsname(laufend)) })).toContainText("3700,00");
  await expect(page.getByRole("button", { name: `Ende: ${deutsch(letzterTag)} kopieren` })).toBeVisible();
  await ohneAxeVerstoesse(page, [`/lohn/arbeitsbescheinigung/${person}`], { unten: true });
});
