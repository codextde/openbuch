import { expect, type Page } from "@playwright/test";
import { dkbCsv } from "./bank-bestaetigen-schritte.ts";
import { umsatzWaehlen } from "./bank-panel.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/* Kasse im Laden und Zahlung am Beleg, Schritte zu bankabgleich.spec.ts */

const KASSE = "/kasse?jahr=2026";
const formular = (page: Page) => page.getByRole("form", { name: "Kassenbuchung eintragen" });
const kassenbuch = (page: Page) => page.getByRole("region", { name: "Kassenbuch" });
const meldung = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

export async function kasseEroeffnen(page: Page) {
  await gehe(page, KASSE);
  await page.getByRole("button", { name: "Kasse eröffnen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Kasse eröffnen" });
  await dialog.getByLabel("Erster Tag").fill("01.10.2026");
  await dialog.getByLabel("Bestand (€)").fill("200");
  await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Eintragen" }).click());
  await expect(dialog).toBeHidden();
  await expect(kassenbuch(page)).toContainText("Anfangsbestand");
  await expect(page.getByRole("button", { name: "Kasse eröffnen …" })).toHaveCount(0);
}

/** 400 € Umsatz, davon 250 € mit Karte: 150 € kommen in die Kasse */
export async function tagEintragen(page: Page) {
  await page.getByRole("link", { name: "Tageseinnahme eintragen" }).click();
  const form = page.getByRole("form", { name: "Tageseinnahme eintragen" });
  await form.getByLabel("Tag", { exact: true }).fill("02.10.2026");
  await form.getByLabel("Z-Nummer (optional)").fill("41");
  await form.getByLabel("Mit 19 % (€)").fill("300");
  await form.getByLabel("Mit 7 % (€)").fill("100");
  await form.getByRole("button", { name: "Kartenzahlungen eintragen" }).click();
  await form.getByLabel("Anbieter", { exact: true }).fill("SumUp");
  await form.getByLabel("Kartenzahlungen (€)").fill("250");
  await form.getByLabel("Gezählt (€, optional)").fill("348");
  await expect(form.getByRole("region", { name: "In der Kasse" })).toContainText("Fehlbetrag 2,00");
  await mitServerAufrufen(page, () => form.getByRole("button", { name: "Buchen" }).click());
  await expect(page).toHaveURL(/\/kasse$/);
  await gehe(page, KASSE);
  await expect(kassenbuch(page)).toContainText("Z 41");
  await expect(page.getByRole("region", { name: "Kartenzahlungen, noch nicht ausgezahlt" })).toContainText("250,00");
}

export async function differenzBuchen(page: Page) {
  await page.getByRole("button", { name: "Differenz buchen …" }).click();
  const dialog = page.getByRole("dialog", { name: /Fehlbetrag buchen/ });
  await dialog.getByLabel("Was weißt du zur Ursache?").fill("Ursache nicht gefunden");
  await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Buchen" }).click());
  await expect(dialog).toBeHidden();
  await expect(meldung(page, /Fehlbetrag von 2,00/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Differenz buchen …" })).toHaveCount(0);
}

export async function ausgabeOhneBeleg(page: Page) {
  await pickOption(formular(page).getByRole("combobox", { name: "Art" }), "Ausgabe ohne Beleg");
  const form = formular(page);
  await form.getByLabel("Datum").fill("05.10.2026");
  await form.getByLabel("Bezahlt an").fill("Wochenmarkt");
  await form.getByLabel("Warum gibt es keinen Beleg?").fill("Beleg nicht erhalten");
  await form.getByRole("combobox", { name: "Kategorie" }).fill("Wareneinkauf");
  await page.getByRole("listbox").getByRole("option").first().click();
  await form.getByLabel("Wofür").fill("Blumen für die Tische");
  await form.getByLabel("Betrag (€)").fill("18,50");
  await mitServerAufrufen(page, () => form.getByRole("button", { name: "Buchen" }).click());
  await expect(meldung(page, /18,50.*mit Eigenbeleg gebucht/)).toBeVisible();
  await expect(kassenbuch(page)).toContainText("Wochenmarkt");
}

/** Die Auszahlung ist um die Gebühr kleiner; der Umsatz schlägt die Tage dazu von selbst vor */
export async function kartenauszahlungZuordnen(page: Page, actor: string) {
  const bank = await import("../src/server/modules/bank/index.ts");
  await bank.importStatement(actor, dkbCsv([["06.10.26", "SumUp Payments Ltd.", "Payout 02.10.", "246,50"]]), null);
  await gehe(page, "/bank?filter=offen");
  await umsatzWaehlen(page.locator(".tx-wrap").filter({ hasText: "SumUp Payments" }).locator(".tx-row"));
  const karten = page.getByRole("region", { name: "Auszahlung von Kartenzahlungen" });
  await expect(karten).toContainText(/3,50.*als Gebühr/);
  await mitServerAufrufen(page, () => karten.getByRole("button", { name: "Kartenzahlungen zuordnen" }).click());
  await gehe(page, KASSE);
  await expect(page.getByRole("region", { name: "Kartenzahlungen, noch nicht ausgezahlt" })).toHaveCount(0);
}

/** `nr` macht die Datei und die Rechnungsnummer eindeutig */
export async function gebuchterBeleg(actor: string, nr = 118, documentDate = "2026-10-03") {
  const documents = await import("../src/server/modules/belege/index.ts");
  const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nr]), filename: "rechnung.jpg" });
  await documents.updateDocument(actor, id, {
    supplierName: "Kaffeerösterei Beispiel GmbH",
    supplierUstId: "",
    invoiceNumber: `K-${nr}`,
    documentDate,
    dueDate: null,
    payment: "bank",
    note: "",
    amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
    positions: [{ category: "software", taxRate: 1900, net: 10_000 }],
  });
  await documents.bookDocument(actor, id);
  return id;
}

/** Skonto nachtragen, einen Teil bar bezahlen, die Zahlung stornieren */
export async function belegBezahlen(page: Page, actor: string) {
  await gehe(page, `/belege/${await gebuchterBeleg(actor)}`);
  await page.getByRole("button", { name: "Skonto, IBAN oder Abbuchung eintragen" }).click();
  const angaben = page.getByRole("dialog", { name: "Zahlungsangaben" });
  await angaben.getByLabel("Skonto in Prozent (optional)").fill("2");
  await angaben.getByLabel("Innerhalb von Tagen").fill("120");
  await mitServerAufrufen(page, () => angaben.getByRole("button", { name: "Speichern" }).click());
  await expect(angaben).toBeHidden();
  await expect(page.locator(".zahlungsangaben")).toContainText("Skonto");

  await page.getByRole("button", { name: "Zahlung erfassen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Zahlung erfassen" });
  await dialog.getByLabel("Am", { exact: true }).fill("07.10.2026");
  await dialog.getByLabel("Betrag in Euro").fill("50");
  await expect(dialog.getByRole("checkbox", { name: /Rest von 69,00/ })).toBeVisible();
  await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Zahlung buchen" }).click());
  await expect(dialog).toBeHidden();
  const zahlung = page.locator(".history-row").filter({ hasText: "bar am 07.10.2026" });
  await expect(zahlung).toContainText("50,00");
  await zahlung.getByRole("button", { name: "Stornieren …" }).click();
  await mitServerAufrufen(page, () => page.getByRole("dialog", { name: "Zahlung stornieren?" }).getByRole("button", { name: "Zahlung stornieren" }).click());
  await expect(zahlung).toHaveCount(0);
}
