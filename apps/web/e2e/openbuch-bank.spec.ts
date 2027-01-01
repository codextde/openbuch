import { expect, type Locator, type Page, test } from "@playwright/test";
import { mitKontierung } from "../src/server/modules/belege/test-kontierung.ts";
import { dkbCsv } from "./bank-bestaetigen-schritte.ts";
import { direktBuchen, umsatzWaehlen } from "./bank-panel.ts";
import { currentDay, vorschauAnheften } from "./daten.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, dkb, einrichten } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { HANDY, LAPTOP } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/**
 * Bank am Handy: einen Beleg überweisen, bevor er gebucht ist, und einen Vorschlag wischen. Nach rechts ordnet zu, nach links
 * lehnt ab, „Rückgängig“ nimmt es zurück. Dazu eine Zahlung, deren Beleg später gebucht wird: Sie zählt nur einmal. Der Finger ist echt (CDP), weil es auf touch-action und die Zeiger des Browsers ankommt.
 */

const DURCHLAUF = "openbuch-bank";
const ACTOR = "system:openbuch-bank-e2e";
const heute = currentDay();

/** Beleg 1 über 119 €, 2 über 238 € und so weiter; `kopie`: dieselbe Rechnung als andere Datei */
async function beleg(nr: number, buchen: boolean, kopie = 0): Promise<string> {
  const belege = await import("../src/server/modules/belege/index.ts");
  const { id } = await belege.uploadDocument(ACTOR, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nr, kopie]), filename: `beleg-${nr}.jpg` });
  await belege.updateDocument(
    ACTOR,
    id,
    mitKontierung({
      ...{ supplierName: `Kontor ${nr} GmbH`, supplierUstId: "", supplierContactId: null, invoiceNumber: `KN-100${nr}`, documentDate: heute, dueDate: null },
      ...{ category: "buero", payment: "bank", note: "", currency: "EUR", exchangeRate: null },
      amounts: [{ taxRate: 1900, net: nr * 100_00, tax: nr * 19_00 }],
    }),
  );
  if (buchen) await belege.bookDocument(ACTOR, id);
  return id;
}

async function abbuchungen(zeilen: readonly (readonly [nr: number, zweck: string, betrag: string])[]) {
  const bank = await import("../src/server/modules/bank/index.ts");
  await bank.importStatement(ACTOR, dkbCsv(zeilen.map(([nr, zweck, betrag]) => [dkb(heute), `Kontor ${nr} GmbH`, zweck, betrag])), null);
}

/** Drei Belege über 119, 238 und 357 €; die ersten beiden sind gebucht und haben eine Abbuchung, die passt */
async function anlegen(): Promise<string> {
  const url = databaseUrlFuer(DURCHLAUF);
  if (!new URL(url).pathname.endsWith("openbuch_bank_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-${DURCHLAUF}`,
  });
  await beleg(1, true);
  await beleg(2, true);
  const ungebucht = await beleg(3, false);
  await abbuchungen([
    [1, "Rechnung KN-1001", "-119,00"],
    [2, "Rechnung KN-1002", "-238,00"],
  ]);
  return ungebucht;
}

/** Der Beleg 4 ist noch nicht gebucht, die Abbuchung 5 ist schon als Kategorie gebucht, bevor es ihren Beleg gibt */
async function zahlungVorDemBeleg(page: Page) {
  const zeile = (nr: number) => page.locator(".tx-wrap").filter({ hasText: `Kontor ${nr} GmbH` });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  const alsKategorie = async (nr: number) => {
    await umsatzWaehlen(zeile(nr).locator(".tx-row"));
    await direktBuchen(panel);
    await panel.getByLabel("Buchen als").selectOption("kategorie");
    await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie" }), "buero");
    await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  };
  await beleg(4, false);
  await abbuchungen([
    [4, "Danke", "-476,00"],
    [5, "Danke", "-595,00"],
  ]);

  await gehe(page, "/bank?filter=alle");
  await alsKategorie(5);
  await expect(zeile(5)).toContainText("Zugeordnet");
  await expect(zeile(4)).toContainText("Zu diesem Beleg?");
  await alsKategorie(4);
  const frage = page.getByRole("dialog", { name: "Gehört das zu Beleg KN-1004 von Kontor 4 GmbH?" });
  await expect(frage).toBeVisible();
  expect(await axeVerstoesse(page), "Frage vor dem Buchen").toEqual([]);
  await frage.getByRole("button", { name: "Ja, gehört dazu" }).click();
  await expect(zeile(4)).toContainText("Wartet auf Beleg");

  await gehe(page, `/belege/${await beleg(5, false)}`);
  const hinweis = page.getByRole("region", { name: "Zahlung schon gebucht" });
  await expect(hinweis).toContainText("schon bezahlt und als");
  expect(await axeVerstoesse(page), "Zahlung schon gebucht").toEqual([]);
  await hinweis.getByRole("button", { name: "Zahlung zu diesem Beleg umhängen" }).click();
  await expect(hinweis).toHaveCount(0);
  await gehe(page, "/bank?filter=alle");
  await expect(zeile(5)).toContainText("Wartet auf Beleg");
}

/** Mit einem Finger waagrecht über das Element ziehen */
async function wischen(page: Page, element: Locator, strecke: number) {
  await element.scrollIntoViewIfNeeded();
  const kasten = (await element.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = [kasten.x + kasten.width / 2 - strecke / 2, kasten.y + kasten.height / 2];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (const teil of [0.25, 0.5, 0.75, 1]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + strecke * teil, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Beleg 1 ist bezahlt, und der Lieferant zieht trotzdem noch ein; Beleg 7 liegt zweimal unter „Überweisungen“ */
async function zweimalBezahlt(page: Page) {
  const zahlungen = await import("../src/server/modules/zahlungen/index.ts");
  await abbuchungen([[1, "Lastschrift zu KN-1001", "-119,00"]]);
  await gehe(page, "/bank?filter=offen");
  const zeile = page.locator(".tx-wrap").filter({ hasText: "Lastschrift zu KN-1001" });
  await expect(zeile).toContainText("Schon bezahlt?");
  await umsatzWaehlen(zeile.locator(".tx-row"));
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel).toContainText("Diese Rechnung ist schon bezahlt am");
  expect(await axeVerstoesse(page, undefined, ".tx-panel"), "Schon bezahlt").toEqual([]);
  await panel.getByRole("button", { name: "Als Forderung behalten" }).click();
  await expect(zeile).toHaveCount(0);
  await gehe(page, "/sonstige-posten");
  await expect(page.getByRole("link", { name: /Doppelt bezahlt: Beleg KN-1001/ })).toBeVisible();

  for (const documentId of [await beleg(7, false), await beleg(7, false, 1)]) {
    const angaben = {
      documentId,
      empfaenger: "Kontor 7 GmbH",
      iban: "DE02 1203 0000 0000 2020 51",
      betrag: 833_00,
      faellig: null,
      zweck: "KN-1007",
      skonto: null,
    };
    await zahlungen.vorabSpeichern(ACTOR, zahlungen.vorabSchema.parse(angaben));
  }
  await gehe(page, "/ueberweisungen");
  const frage = page.getByText("Sieht aus wie der Beleg KN-1007, der auch in dieser Liste steht");
  await expect(frage).toHaveCount(2);
  expect(await axeVerstoesse(page), "Zwei gleiche Rechnungen").toEqual([]);
  await page
    .getByRole("button", { name: /Kontor 7 GmbH.*: Das sind zwei verschiedene Rechnungen/ })
    .first()
    .click();
  await expect(frage).toHaveCount(0);
}

test("überweist einen Beleg vor dem Buchen und nimmt Vorschläge mit einem Wisch an oder lehnt sie ab", async ({ browser }) => {
  const context = await browser.newContext({ viewport: LAPTOP, hasTouch: true });
  await vorschauAnheften(context);
  const page = await context.newPage();
  // Am Handy öffnen die Einstellungen als Liste; eingerichtet wird am Laptop
  await einrichten(page);
  await page.setViewportSize(HANDY);
  const ungebucht = await anlegen();

  await gehe(page, `/belege/${ungebucht}`);
  await page.getByRole("button", { name: "Jetzt überweisen" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Empfänger")).toHaveValue("Kontor 3 GmbH");
  await expect(dialog.getByLabel("Betrag in €")).toHaveValue("357,00");
  await dialog.getByLabel("IBAN").fill("DE02 1203 0000 0000 2020 51");
  expect(await axeVerstoesse(page), "Überweisen vor dem Buchen").toEqual([]);
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await expect(page).toHaveURL(/\/ueberweisungen\?/);
  await expect(page.getByRole("checkbox", { name: /Kontor 3 GmbH.* überweisen/ })).toBeChecked();

  await gehe(page, "/bank");
  await umsatzWaehlen(page.locator(".tx-row").filter({ hasText: "Kontor 1 GmbH" }));
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  const vorschlag = panel.locator(".wisch");
  await expect(vorschlag).toContainText("KN-1001");
  await expect(panel.getByRole("button", { name: "Zuordnen", exact: true })).toBeVisible();

  // Zu kurz: nichts geschieht. Weit genug: erst vorgemerkt, „Rückgängig“ lässt alles, wie es war
  await wischen(page, vorschlag, 50);
  await expect(panel.getByRole("button", { name: "Rückgängig" })).toHaveCount(0);
  await wischen(page, vorschlag, 160);
  await expect(panel.getByText("Wird gleich zugeordnet.")).toBeVisible();
  // Nur das Panel: Gerollt liegen Filter und Liste halb unter der Kopfzeile
  expect(await axeVerstoesse(page, undefined, ".tx-panel"), "Vorgemerkter Wisch").toEqual([]);
  await panel.getByRole("button", { name: "Rückgängig" }).click();
  await expect(panel.getByText("Nach rechts wischen ordnet zu, nach links lehnt ab.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Zuordnen", exact: true })).toBeEnabled();

  await wischen(page, vorschlag, 160);
  // Nach der Bedenkzeit gebucht; das Panel zeigt danach den nächsten offenen Umsatz
  await expect(vorschlag).toContainText("KN-1002", { timeout: 15_000 });

  // Solange die Zuordnung davor noch läuft, nimmt die Karte keinen Wisch an
  await expect(panel.getByRole("button", { name: "Zuordnen", exact: true })).toBeEnabled();
  await wischen(page, vorschlag, -160);
  await expect(panel.getByText("Wird gleich abgelehnt.")).toBeVisible();
  await expect(vorschlag).toHaveCount(0, { timeout: 15_000 });
  await gehe(page, "/bank?filter=alle");
  await expect(page.locator(".tx-wrap").filter({ hasText: "Kontor 1 GmbH" })).toContainText("Zugeordnet");
  await expect(page.locator(".tx-wrap").filter({ hasText: "Kontor 2 GmbH" })).toContainText("Beleg fehlt");

  await page.setViewportSize(LAPTOP);
  await zahlungVorDemBeleg(page);
  await zweimalBezahlt(page);
  await context.close();
});
