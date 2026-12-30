import { expect, test } from "@playwright/test";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten, fristenOeffnen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/**
 * Nach der Voranmeldung: Umsatzsteuer als Überweisung samt GiroCode, eine spätere Buchung mit Begründung als erledigt
 * vermerken und eine für den falschen Zeitraum gesendete Voranmeldung ersetzen.
 */

const DURCHLAUF = "ueberweisungen-steuern";

/** Gesendete Voranmeldung für Oktober mit 190,00 € Zahllast und eine Rechnung über 500,00 € netto, die danach kam */
async function bestandAnlegen(): Promise<void> {
  const url = databaseUrlFuer(DURCHLAUF);
  if (!new URL(url).pathname.endsWith("ueberweisungen_steuern_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-${DURCHLAUF}`,
  });
  const { closeDatabase, db, schema } = await import("../src/server/db/index.ts");
  try {
    const actor = "system:ueberweisungen-steuern-e2e";
    const bank = await import("../src/server/modules/bank/index.ts");
    const contacts = await import("../src/server/modules/stammdaten/contacts.ts");
    const invoices = await import("../src/server/modules/rechnungen/index.ts");
    const vat = await import("../src/server/modules/umsatzsteuer/vat.ts");
    const { kleinunternehmerStand } = await import("../src/server/modules/auswertungen/test-umsatz-stand.ts");
    const { eq } = await import("drizzle-orm");
    await bank.createAccount(actor, { name: "Geschäftskonto", iban: "DE89370400440532013000" });
    await db.update(schema.company).set({ versteuerung: "soll" });
    const kunde = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "a@b.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const rechnung = async (unitPrice: number, issueDate: string) => {
      const draft = await invoices.createDraft(actor, {
        contactId: kunde.id,
        issueDate,
        serviceFrom: null,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        lines: [{ description: "Leistung", quantity: 1000, unit: "Psch." as const, unitPrice, taxRate: 1900 }],
      });
      await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    };
    await rechnung(100_000, "2026-10-05");
    const { id } = await vat.saveDraft(actor, { year: 2026, month: 10 }, { mode: "berechnet" });
    await db.update(schema.vatReturns).set({ status: "sent", sentAt: new Date(), lockedAt: new Date() }).where(eq(schema.vatReturns.id, id));
    await rechnung(50_000, "2026-10-20");
  } finally {
    await closeDatabase();
  }
}

test("Umsatzsteuer überweisen, Änderung vermerken und falschen Zeitraum ersetzen", async ({ page }) => {
  await einrichten(page);
  await bestandAnlegen();

  await gehe(page, "/ueberweisungen/einstellungen");
  await page.getByRole("button", { name: "Zahlungsweg Umsatzsteuer ändern" }).click();
  const weg = page.getByRole("dialog", { name: "Umsatzsteuer bezahlen" });
  await weg.getByText("Ich überweise selbst").click();
  await weg.getByLabel("Finanzamt", { exact: true }).fill("Finanzamt Regensburg");
  await weg.getByRole("button", { name: "Speichern" }).click();
  await expect(weg.getByLabel("IBAN")).toHaveAccessibleDescription(/Gib die IBAN ein; sie steht auf jedem Bescheid\./);
  await weg.getByLabel("IBAN").fill("DE02120300000000202051");
  await weg.getByLabel("Steuernummer").fill("198/113/10010");
  await weg.getByLabel("Gilt für alles, was fällig wird ab").fill("01.11.2026");
  await weg.getByRole("button", { name: "Speichern" }).click();
  await expect(weg).toBeHidden();
  await expect(page.getByText("Umsatzsteuer: gespeichert.")).toBeVisible();

  await gehe(page, "/ueberweisungen");
  const formular = page.getByRole("form", { name: "SEPA-Überweisung erzeugen" });
  await expect(formular).toContainText("Finanzamt Regensburg");
  await expect(formular).toContainText(/190,00\s€/);

  // Auf der Seite der Voranmeldung derselbe Betrag als GiroCode, darunter die spätere Rechnung
  await gehe(page, "/umsatzsteuer/2026-10");
  await page.locator("summary").filter({ hasText: "GiroCode" }).click();
  await expect(page.getByRole("img", { name: /GiroCode: 190,00\s€ an Finanzamt Regensburg/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Seit der Meldung geändert" })).toContainText(/Kz 81 \+500,00\s€/);
  await page.getByRole("link", { name: "Änderungen nach allen Meldungen 2026" }).click();
  await warteAufSeite(page);
  const oktober = page.getByRole("region", { name: "Oktober 2026" });
  await ohneAxeVerstoesse(page, ["/umsatzsteuer/aenderungen?jahr=2026"]);
  await oktober.getByRole("button", { name: /: erledigt$/ }).click();
  const vermerk = page.getByRole("dialog", { name: "Änderung als erledigt vermerken" });
  await vermerk.getByRole("button", { name: "Erledigt" }).click();
  await expect(vermerk.getByLabel("Begründung")).toHaveAccessibleDescription(/Gib an, warum die Meldung so bleiben kann\./);
  await vermerk.getByLabel("Begründung").fill("Geht in die Umsatzsteuererklärung");
  await vermerk.getByRole("button", { name: "Erledigt" }).click();
  await expect(vermerk).toBeHidden();
  await expect(oktober).toContainText("Alle Änderungen sind erledigt.");
  await oktober.getByRole("button", { name: "1 erledigte anzeigen" }).click();
  await expect(oktober).toContainText("Geht in die Umsatzsteuererklärung");

  // Das Finanzamt wollte das Quartal: nach der Rückfrage zählt die Meldung für Oktober nicht mehr
  await gehe(page, "/umsatzsteuer/2026-10");
  await fristenOeffnen(page);
  const zeitraum = page.getByRole("form", { name: "Voranmeldungszeitraum 2026" });
  await zeitraum.getByLabel("Zeitraum", { exact: true }).selectOption({ label: "vierteljährlich" });
  await zeitraum.getByRole("button", { name: "Zeitraum speichern" }).click();
  const frage = page.getByRole("dialog", { name: "Gesendete Voranmeldungen ersetzen?" });
  await expect(frage).toContainText("Oktober 2026");
  await frage.getByRole("button", { name: "Zeitraum ändern und ersetzen" }).click();
  await expect(page.getByText(/Sende jetzt die Voranmeldungen für den richtigen Zeitraum\./)).toBeVisible();
  await gehe(page, "/ueberweisungen");
  await expect(page.getByText("Finanzamt Regensburg")).toHaveCount(0);
});
