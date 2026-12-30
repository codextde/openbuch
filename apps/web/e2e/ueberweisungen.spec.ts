import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/**
 * Überweisungen jeder Art: freie Überweisung und Teilbetrag eines Belegs vorbereiten, zusammen in eine Datei packen, die
 * einzelnen Überweisungen unter „Erzeugt“ sehen und eine davon als Vorlage wieder verwenden.
 */

const DURCHLAUF = "ueberweisungen";
const VERMIETER = "DE02120300000000202051";

/** Zwei Bankkonten und ein gebuchter, offener Beleg über 119,00 € mit IBAN des Lieferanten */
async function bestandAnlegen(): Promise<{ beleg: string }> {
  const url = databaseUrlFuer(DURCHLAUF);
  if (!new URL(url).pathname.endsWith("ueberweisungen_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-${DURCHLAUF}`,
  });
  const { closeDatabase } = await import("../src/server/db/index.ts");
  try {
    const actor = "system:ueberweisungen-e2e";
    const bank = await import("../src/server/modules/bank/index.ts");
    const contacts = await import("../src/server/modules/stammdaten/contacts.ts");
    const documents = await import("../src/server/modules/belege/documents.ts");
    await bank.createAccount(actor, { name: "Geschäftskonto", iban: "DE89370400440532013000" });
    await bank.createAccount(actor, { name: "Rücklage", iban: "DE75512108001245126199" });
    const lieferant = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Bürobedarf Süd GmbH",
      strasse: "",
      plz: "",
      ort: "",
      land: "DE",
      email: "",
      ustId: "",
      iban: "DE23750500000000123456",
      leitwegId: "",
      defaultFormat: null,
      isCustomer: false,
      isSupplier: true,
    });
    const { id: beleg } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]), filename: "papier.jpg" });
    await documents.updateDocument(actor, beleg, {
      supplierName: "Bürobedarf Süd GmbH",
      supplierUstId: "",
      supplierContactId: lieferant.id,
      invoiceNumber: "R-2041",
      documentDate: "2026-10-03",
      dueDate: "2026-10-17",
      payment: "bank",
      note: "",
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      positions: [{ category: "buero", taxRate: 1900, net: 10_000 }],
    });
    await documents.bookDocument(actor, beleg);
    return { beleg };
  } finally {
    await closeDatabase();
  }
}

async function freieUeberweisung(page: Page) {
  await page.getByRole("button", { name: "Überweisung vorbereiten" }).click();
  await page.getByRole("menuitem", { name: "An einen Empfänger" }).click();
  const dialog = page.getByRole("dialog", { name: "Überweisung vorbereiten" });
  await dialog.getByRole("button", { name: "Vorbereiten" }).click();
  await expect(dialog.getByLabel("Empfänger")).toHaveAccessibleDescription(/Gib den Empfänger ein\./);
  await dialog.getByLabel("Empfänger").fill("Hausverwaltung Nord");
  await dialog.getByLabel("IBAN").fill(VERMIETER);
  await expect(dialog.getByLabel("IBAN")).toHaveAccessibleDescription(/DKB .*BLZ 120 300 00/);
  await dialog.getByLabel("Betrag in €").fill("800");
  await dialog.getByLabel("Verwendungszweck").fill("Miete Büro");
  await dialog.getByRole("button", { name: "Vorbereiten" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Überweisung vorbereitet.")).toBeVisible();
}

test("Überweisungen vorbereiten, erzeugen und als Vorlage wieder verwenden", async ({ page }) => {
  await einrichten(page);
  await bestandAnlegen();
  await gehe(page, "/ueberweisungen");
  await freieUeberweisung(page);

  // Vom Beleg zuerst nur einen Teil
  await page.getByRole("button", { name: "Aktionen für Bürobedarf Süd GmbH R-2041" }).click();
  await page.getByRole("menuitem", { name: "Betrag, Termin und Zweck ändern …" }).click();
  const teil = page.getByRole("dialog", { name: "Überweisung an Bürobedarf Süd GmbH" });
  await teil.getByLabel("Zu überweisen in €").fill("200");
  await teil.getByRole("button", { name: "Speichern" }).click();
  await expect(teil.getByLabel("Zu überweisen in €")).toHaveAccessibleDescription("Offen sind nur 119,00 €.");
  await teil.getByLabel("Zu überweisen in €").fill("50,00");
  await teil.getByRole("button", { name: "Speichern" }).click();
  await expect(teil).toBeHidden();
  await ohneAxeVerstoesse(page, ["/ueberweisungen"]);

  const formular = page.getByRole("form", { name: "SEPA-Überweisung erzeugen" });
  await formular.getByRole("checkbox", { name: "Bürobedarf Süd GmbH R-2041 überweisen" }).check();
  await formular.getByRole("checkbox", { name: "Hausverwaltung Nord, Miete Büro überweisen" }).check();
  await expect(formular).toContainText("2 ausgewählt · 850,00 €");
  const download = page.waitForEvent("download");
  await formular.getByRole("button", { name: "SEPA-Datei erzeugen" }).click();
  const xml = readFileSync((await (await download).path())!, "utf8");
  expect(xml).toContain("<CtrlSum>850.00</CtrlSum>");
  expect(xml).toContain('<InstdAmt Ccy="EUR">50.00</InstdAmt>');
  await expect(page.getByText(/erzeugt: 2 Überweisungen über 850,00\s€/)).toBeVisible();
  // Der Rest des Belegs steht von selbst wieder da
  await expect(formular).toContainText("Davon 50,00 € schon unterwegs");
  await expect(formular).not.toContainText("Hausverwaltung Nord");

  await page.getByRole("navigation", { name: "Bereiche der Überweisungen" }).getByRole("link", { name: "Erzeugt" }).click();
  await warteAufSeite(page);
  const erzeugt = page.getByRole("region", { name: "Erzeugte Überweisungen" });
  await expect(erzeugt.locator(".table-row:not(.head)")).toHaveCount(2);
  await erzeugt.getByRole("button", { name: /Aktionen für Hausverwaltung Nord/ }).click();
  await page.getByRole("menuitem", { name: "Als Vorlage speichern …" }).click();
  const vorlage = page.getByRole("dialog", { name: "Neue Vorlage" });
  await vorlage.getByLabel("Name der Vorlage").fill("Miete");
  await vorlage.getByRole("button", { name: "{monat}", exact: true }).click();
  await expect(vorlage.getByLabel("Verwendungszweck")).toHaveValue("Miete Büro {monat}");
  await vorlage.getByRole("button", { name: "Speichern" }).click();
  await expect(vorlage).toBeHidden();

  await page.getByRole("navigation", { name: "Bereiche der Überweisungen" }).getByRole("link", { name: "Vorlagen" }).click();
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Vorlage Miete verwenden" }).click();
  const neu = page.getByRole("dialog", { name: "Überweisung vorbereiten" });
  await expect(neu.getByLabel("Verwendungszweck")).toHaveValue(/^Miete Büro \p{L}+ \d{4}$/u);
  await neu.getByRole("button", { name: "Vorbereiten" }).click();
  await expect(neu).toBeHidden();
  // Die Liste der Vorlagen zeigt den Zweck ausgefüllt
  await expect(page.getByText(/^Miete Büro \p{L}+ \d{4}$/u)).toBeVisible();
  await gehe(page, "/ueberweisungen");
  await expect(formular).toContainText("Hausverwaltung Nord");

  // Mit dem GiroCode bezahlt: aus der Liste und wieder zurück
  await page.getByRole("button", { name: /^Aktionen für Hausverwaltung Nord/ }).click();
  await page.getByRole("menuitem", { name: "Als überwiesen vermerken …" }).click();
  await page.getByRole("dialog", { name: "Als überwiesen vermerken?" }).getByRole("button", { name: "Vermerken" }).click();
  await expect(formular).not.toContainText("Hausverwaltung Nord");
  const vermerkt = page.getByRole("region", { name: "Als überwiesen vermerkt" });
  await expect(vermerkt).toContainText("800,00 €");
  await vermerkt.getByRole("button", { name: "Vermerk zu Hausverwaltung Nord zurücknehmen" }).click();
  await expect(vermerkt).toBeHidden();
  await expect(formular).toContainText("Hausverwaltung Nord");

  // Auf der Sperrliste ist sie nicht mehr auswählbar
  await gehe(page, "/ueberweisungen/einstellungen");
  const sperre = page.getByRole("form", { name: "IBAN sperren" });
  await sperre.getByLabel("IBAN").fill(VERMIETER);
  await sperre.getByLabel("Grund (optional)").fill("Gefälschte Rechnung");
  await sperre.getByRole("button", { name: "Sperren" }).click();
  await expect(page.getByText("IBAN gesperrt.")).toBeVisible();
  await gehe(page, "/ueberweisungen");
  await expect(page.getByRole("checkbox", { name: /^Hausverwaltung Nord/ })).toBeDisabled();
  await expect(page.getByText("IBAN steht auf deiner Sperrliste (Gefälschte Rechnung)")).toBeVisible();
});
