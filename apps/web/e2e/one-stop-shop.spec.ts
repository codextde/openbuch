import { ossQuartalKey, ossQuartalNach, ossQuartalTage, ossQuartalText, ossQuartalVon } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten, kundeWaehlen, landWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { pickOption } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/*
 * One-Stop-Shop in eigener Firma (Durchlauf „one-stop-shop“): Verzicht auf die Schwelle und Anmeldung eintragen, Rechnung an eine
 * Privatkundin in Frankreich mit 20 %, Meldung des Quartals prüfen, Datei laden und die Abgabe vermerken. Sätze, Konten, Berichtigungen,
 * Dateiformat und Zahlung prüfen die Tests neben den Modulen (packages/core/src/oss*.test.ts, modules/oss).
 */

test.describe.configure({ mode: "serial" });

const heute = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
/** Das letzte abgelaufene Quartal: Nur dafür nimmt die Seite den Vermerk an */
const { von } = ossQuartalTage(ossQuartalVon(heute));
const letztes = ossQuartalVon(new Date(Date.parse(von) - 86_400_000).toISOString().slice(0, 10));
const tage = ossQuartalTage(letztes);

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => {
  await page?.context().close();
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

test("Verzicht auf die Schwelle und Anmeldung eintragen, dann eine Rechnung mit dem Satz des Ziellands festschreiben", async () => {
  test.setTimeout(240_000);
  await einrichten(page);
  await gehe(page, "/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Camille Beispiel");
  await page.getByLabel("Straße und Hausnummer").fill("Rue Exemple 4");
  await page.getByLabel("PLZ").fill("69002");
  await page.getByLabel("Ort").fill("Lyon");
  await landWaehlen(page, "FR");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  await gehe(page, "/umsatzsteuer/oss");
  const einstellung = page.getByRole("form", { name: "Welche Steuer gilt" });
  await pickOption(einstellung.getByRole("combobox", { name: "Neu eintragen" }), "Steuer des Ziellands, freiwillig");
  await einstellung.getByLabel("Gilt für Leistungen ab").fill(tage.von);
  await einstellung.getByRole("button", { name: "Speichern" }).click();
  await expect(einstellung.getByText(/Steuer des Ziellands, auf die Schwelle verzichtet/)).toBeVisible();
  const anmeldung = page.getByRole("form", { name: "Anmeldung beim BZSt" });
  await anmeldung.getByLabel("Angemeldet ab").fill(tage.von);
  await anmeldung.getByRole("button", { name: "Anmeldung eintragen" }).click();
  await expect(anmeldung.getByText(/Angemeldet seit/)).toBeVisible();

  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Camille Beispiel · Lyon");
  await page.getByLabel("Rechnungsdatum").fill(tage.bis);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await pickOption(page.getByRole("combobox", { name: "Umsatzsteuer", exact: true }), "Ware an Privatkunden mit Steuer des Ziellands");
  await expect(page.getByRole("combobox", { name: "Land der Umsatzsteuer" })).toContainText("Frankreich");
  await bezeichnungFeld(page, 1).fill("Tischlampe");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await expect(page.getByText("120,00\u00a0€").first()).toBeVisible();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
});

test("Meldung des Quartals: Zeile für Frankreich, Datei für das Portal, Abgabe vermerken", async () => {
  await gehe(page, "/umsatzsteuer/oss");
  await page.getByRole("link", { name: ossQuartalText(letztes) }).click();
  await warteAufSeite(page);
  await expect(page.getByRole("heading", { name: ossQuartalText(letztes), level: 1 })).toBeVisible();
  const zeilen = page.getByRole("region", { name: "Umsätze je Land und Steuersatz" });
  await expect(zeilen.getByRole("row", { name: /Frankreich/ })).toContainText("20,00\u00a0€");
  await expect(page.getByRole("heading", { name: "Zu zahlen: 20,00\u00a0€" })).toBeVisible();

  const datei = await page.request.get(`/api/oss/${ossQuartalKey(letztes)}/datei`);
  expect(await datei.text()).toMatch(/^#v2\.0/);
  const pdf = await page.request.get(`/api/oss/${ossQuartalKey(letztes)}/pdf`);
  expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  await page.getByLabel("Abgegeben am").fill(heute);
  await page.getByRole("button", { name: "Abgabe vermerken" }).click();
  await bestaetigen(page, "Abgabe vermerken");
  await expect(page.getByRole("heading", { name: /^Abgegeben am/ })).toBeVisible();

  // Das laufende Quartal lässt sich erst nach seinem Ende vermerken
  await gehe(page, `/umsatzsteuer/oss/${ossQuartalKey(ossQuartalNach(letztes))}`);
  await expect(page.getByLabel("Abgegeben am")).toHaveCount(0);
  await ohneAxeVerstoesse(page, ["/umsatzsteuer/oss", `/umsatzsteuer/oss/${ossQuartalKey(letztes)}`]);
});

test("Barverkauf ohne Rechnung mit Land, Satz und Leistungsdatum steht im laufenden Quartal", async () => {
  await gehe(page, "/kasse");
  const kasse = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await pickOption(kasse.getByRole("combobox", { name: "Art", exact: true }), "Bareinnahme ohne Rechnung");
  await kasse.getByLabel("Betrag (€)").fill("121,00");
  await kasse.getByRole("combobox", { name: "Umsatzsteuer", exact: true }).selectOption({ label: "EU: Ware an Privatkunden mit Steuer des Ziellands" });
  await pickOption(kasse.getByRole("combobox", { name: "Land der Umsatzsteuer" }), "Niederlande");
  await expect(kasse.getByRole("combobox", { name: "Steuersatz" })).toContainText("21\u00a0%");
  await kasse.getByLabel("Notiz").fill("Messe Utrecht");
  expect(await axeVerstoesse(page)).toEqual([]);
  await kasse.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByText(/Bareinnahme über 121,00\u00a0€, Erlöse Niederlande 21 %/)).toBeVisible();

  await gehe(page, `/umsatzsteuer/oss/${ossQuartalKey(ossQuartalVon(heute))}`);
  const zeilen = page.getByRole("region", { name: "Umsätze je Land und Steuersatz" });
  await expect(zeilen.getByRole("row", { name: /Niederlande/ })).toContainText("21,00\u00a0€");
});
