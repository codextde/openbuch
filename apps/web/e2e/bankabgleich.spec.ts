import { expect, type Page, test } from "@playwright/test";
import { umsatzWaehlen } from "./bank-panel.ts";
import { type DkbZeile, dkbCsv } from "./bank-bestaetigen-schritte.ts";
import { ausgabeOhneBeleg, belegBezahlen, differenzBuchen, kartenauszahlungZuordnen, kasseEroeffnen, tagEintragen } from "./bankabgleich-kasse.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten } from "./einrichtung.ts";
import { ersetzenInAbgegebenenZeitraum, sammelbuchungInAbgegebenenZeitraum } from "./sammel-voranmeldung.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";

/* Bankabgleich von OpenBuch: Posten suchen, mehrere zuordnen, gemeinsam buchen, Regeln und Beleg zur Abbuchung */

const DURCHLAUF = "bankabgleich";
const ACTOR = "system:bankabgleich-e2e";
const ZEILEN: DkbZeile[] = [
  ["12.10.26", "Lindenhof Studio GmbH", "Sammelzahlung Oktober", "714,00"],
  ["13.10.26", "Musterbank AG", "Kontofuehrung 08/2026", "-9,90"],
  ["14.10.26", "Musterbank AG", "Kontofuehrung 09/2026", "-9,90"],
  ["15.10.26", "Musterbank AG", "Kontofuehrung 10/2026", "-9,90"],
  ["16.10.26", "Parkhaus Am Dom", "Kartenzahlung", "-12,50"],
  ["17.10.26", "Papierhandel Beispiel", "Druckerpapier", "-45,90"],
];

function umgebung() {
  const url = databaseUrlFuer(DURCHLAUF);
  if (!new URL(url).pathname.endsWith("bankabgleich_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-${DURCHLAUF}`,
  });
}

/** Zwei offene Rechnungen über 595,00 € und 119,00 €, dazu sechs Umsätze */
async function bestandAnlegen(): Promise<string[]> {
  const bank = await import("../src/server/modules/bank/index.ts");
  const contacts = await import("../src/server/modules/stammdaten/contacts.ts");
  const invoices = await import("../src/server/modules/rechnungen/index.ts");
  const { kleinunternehmerStand } = await import("../src/server/modules/auswertungen/test-umsatz-stand.ts");
  const kunde = await contacts.createContact(ACTOR, {
    kundennummer: "",
    name: "Lindenhof Studio GmbH",
    strasse: "Lindenweg 3",
    plz: "10115",
    ort: "Berlin",
    land: "DE",
    email: "buchhaltung@lindenhof.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  });
  const nummern: string[] = [];
  for (const unitPrice of [50_000, 10_000]) {
    const entwurf = await invoices.createDraft(ACTOR, {
      contactId: kunde.id,
      issueDate: "2026-10-05",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      buyerOrderReference: "",
      lines: [{ description: "Fotoproduktion", quantity: 1000, unit: "Psch.", unitPrice, taxRate: 1900 }],
    });
    nummern.push((await invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand)).number ?? "");
  }
  await bank.importStatement(ACTOR, dkbCsv(ZEILEN), null);
  return nummern;
}

const zeile = (page: Page, text: string) => page.locator(".tx-wrap").filter({ hasText: text });
const panel = (page: Page) => page.getByRole("complementary", { name: "Zuordnung" });

test.beforeAll(umgebung);
test.afterAll(async () => {
  const { closeDatabase } = await import("../src/server/db/index.ts");
  await closeDatabase();
});

test("Posten suchen, gemeinsam buchen, Regel anlegen und Beleg zur Abbuchung", async ({ page }) => {
  await einrichten(page);
  const nummern = await bestandAnlegen();

  await test.step("Eine Zahlung für zwei Rechnungen", async () => {
    await gehe(page, "/bank?filter=alle");
    await umsatzWaehlen(zeile(page, "Sammelzahlung Oktober").locator(".tx-row"));
    const suche = panel(page).getByLabel("Rechnung, Beleg oder Voranmeldung");
    await suche.fill(nummern[0]!);
    await panel(page).locator(".posten-zeile", { hasText: nummern[0]! }).getByRole("checkbox").check();
    await suche.fill("119");
    await panel(page).locator(".posten-zeile", { hasText: nummern[1]! }).getByRole("checkbox").check();
    await expect(panel(page).locator(".posten-stand")).toContainText("Passt genau");
    await mitServerAufrufen(page, () =>
      panel(page)
        .getByRole("button", { name: /zuordnen/i })
        .first()
        .click(),
    );
    await expect(zeile(page, "Sammelzahlung Oktober")).toContainText("Zugeordnet");
  });

  await test.step("Drei Abbuchungen der Bank auf einmal als Gebühren buchen", async () => {
    await gehe(page, "/bank?filter=alle");
    for (const monat of ["08", "09", "10"]) await zeile(page, `Kontofuehrung ${monat}/2026`).getByRole("checkbox").check();
    await expect(page.getByText("3 ausgewählt")).toBeVisible();
    await page.getByRole("button", { name: "Kategorie …" }).click();
    const dialog = page.getByRole("dialog", { name: "3 Umsätze auf eine Kategorie buchen" });
    await dialog.getByLabel("Buchen als").selectOption("gebuehren");
    await expect(dialog.getByRole("table", { name: "Summen je Konto" })).toContainText("−29,70");
    await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "3 Umsätze buchen" }).click());
    await expect(zeile(page, "Kontofuehrung 10/2026")).toContainText("Zugeordnet");
  });

  await test.step("Nach der dritten gleichen Buchung wird daraus eine Regel", async () => {
    await umsatzWaehlen(zeile(page, "Kontofuehrung 10/2026").locator(".tx-row"));
    await panel(page).getByRole("link", { name: "Regel anlegen …" }).click();
    await warteAufSeite(page);
    const dialog = page.getByRole("dialog", { name: "Neue Regel" });
    await expect(dialog.getByLabel("Name enthält")).toHaveValue("Musterbank AG");
    await expect(dialog.getByLabel("Buchen als")).toHaveValue("gebuehren");
    await dialog.getByRole("checkbox", { name: "Neue Umsätze ohne Klick buchen" }).check();
    await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Regel speichern" }).click());
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "Deine Regeln" }).locator("..")).toContainText("bucht ohne Klick");

    const bank = await import("../src/server/modules/bank/index.ts");
    await bank.importStatement(ACTOR, dkbCsv([["18.10.26", "Musterbank AG", "Kontofuehrung 11/2026", "-9,90"]]), null);
    await gehe(page, "/bank?filter=automatisch");
    await expect(page.locator(".tx-row")).toHaveCount(1);
    await expect(zeile(page, "Kontofuehrung 11/2026")).toContainText("Zugeordnet");
  });

  await test.step("Beleg an der Abbuchung hochladen: Lieferant und Betrag stehen schon da", async () => {
    await gehe(page, "/bank?filter=offen");
    await umsatzWaehlen(zeile(page, "Druckerpapier").locator(".tx-row"));
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await panel(page).getByLabel("Belegdatei").setInputFiles({ name: "quittung.png", mimeType: "image/png", buffer: png });
    await expect(page).toHaveURL(/\/belege\/[0-9a-f-]{36}/);
    await warteAufSeite(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Papierhandel Beispiel");
    await expect(page.getByText("für diesen Umsatz hochgeladen")).toBeVisible();
  });

  await test.step("Ohne Beleg schreibt OpenBuch einen Eigenbeleg", async () => {
    await gehe(page, "/bank?filter=alle");
    await umsatzWaehlen(zeile(page, "Parkhaus Am Dom").locator(".tx-row"));
    await panel(page).getByRole("button", { name: "Kein Beleg …" }).click();
    const dialog = page.getByRole("dialog", { name: "Ohne Beleg buchen" });
    await dialog.getByLabel("Wofür").fill("Parken beim Kundentermin");
    await dialog.getByRole("combobox", { name: "Kategorie" }).fill("Reise");
    await page.getByRole("option").first().click();
    await dialog.getByLabel("Warum gibt es keinen Beleg?").fill("Automat druckt keinen Beleg");
    await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Buchen und zuordnen" }).click());
    await expect(dialog).toBeHidden();
    await expect(zeile(page, "Parkhaus Am Dom")).toContainText("Zugeordnet");
  });

  await test.step("Ausgeblendetes verlässt „Offen“, bleibt mit Grund sichtbar und kommt zurück", async () => {
    await gehe(page, "/bank?filter=offen");
    await umsatzWaehlen(zeile(page, "Druckerpapier").locator(".tx-row"));
    await panel(page).getByRole("button", { name: "Weitere Möglichkeiten" }).click();
    await page.getByRole("menuitem", { name: "Ausblenden …" }).click();
    const dialog = page.getByRole("dialog", { name: "Umsatz ausblenden" });
    await dialog.getByRole("button", { name: "Ausblenden" }).click();
    await expect(dialog.getByLabel("Grund")).toHaveAttribute("aria-invalid", "true");
    await dialog.getByLabel("Grund").fill("Doppelt vorhanden");
    await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Ausblenden" }).click());
    await expect(zeile(page, "Druckerpapier")).toHaveCount(0);
    await page.getByRole("link", { name: /1 Umsatz ausgeblendet/ }).click();
    await umsatzWaehlen(zeile(page, "Druckerpapier").locator(".tx-row"));
    await expect(panel(page)).toContainText("Doppelt vorhanden");
    await mitServerAufrufen(page, () => panel(page).getByRole("button", { name: "Wieder einblenden" }).click());
    await gehe(page, "/bank?filter=offen");
    await expect(zeile(page, "Druckerpapier")).toHaveCount(1);
  });

  await test.step("Kasse eröffnen", () => kasseEroeffnen(page));
  await test.step("Tageseinnahme mit Kartenzahlungen und Zählung", () => tagEintragen(page));
  await test.step("Fehlbetrag buchen", () => differenzBuchen(page));
  await test.step("Ausgabe ohne Beleg", () => ausgabeOhneBeleg(page));
  await test.step("Auszahlung der Karten zuordnen", () => kartenauszahlungZuordnen(page, ACTOR));
  await test.step("Beleg auf Rechnung: Skonto eintragen, bar bezahlen, stornieren", () => belegBezahlen(page, ACTOR));
  await test.step("Sammelbuchung in eine abgegebene Voranmeldung: eine Frage für alle", () =>
    sammelbuchungInAbgegebenenZeitraum(page, ACTOR, databaseUrlFuer(DURCHLAUF)));
  await test.step("Beleg durch die korrigierte E-Rechnung ersetzen: dieselbe Frage", () => ersetzenInAbgegebenenZeitraum(page, ACTOR));
});
