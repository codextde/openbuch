import { type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { USER } from "./daten.ts";
import { databaseUrlFuer, FINTS_PRODUKT_E2E, FINTS_SENDEN_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, bankVerbinden, einrichten, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/**
 * Überweisung über FinTS an die nachgebaute Bank (@haben/import/fints-testbank): Bank ohne gespeicherte PIN verbinden, Stand
 * bei der Bank sehen, Senden einschalten, eine Überweisung mit abweichendem Namen erst nach dem Hinweis und der Freigabe in
 * der App senden und einen Auftrag ohne Antwort als unklar sehen.
 */

const GIRO = "DE02120300000000202051";
const BERTA = "DE34200505501234567890";
const ANNA = "DE23750500000000123456";

/** Zugangsdaten eingeben und das TAN-Verfahren wählen */
async function anmelden(page: Page, bank: FintsTestbank, verfahren: string) {
  await gehe(page, "/einstellungen?bereich=bank");
  await bankVerbinden(page, "FinTS (PIN/TAN)");
  const form = page.getByRole("form", { name: "Über FinTS verbinden" });
  await form.getByLabel("Bankleitzahl").fill("12030000");
  await form.getByLabel("FinTS-Adresse der Bank").fill(bank.url);
  await form.getByLabel("Anmeldename").fill("max");
  await form.getByLabel("PIN").fill("12345");
  await form.getByRole("checkbox", { name: /Für den täglichen Abruf speichern/ }).uncheck();
  await form.getByRole("button", { name: "Verbinden" }).click();
  const freigabe = page.getByRole("form", { name: "Freigabe bei der Bank" });
  await freigabe.getByLabel("TAN-Verfahren").selectOption({ label: verfahren });
  await freigabe.getByRole("button", { name: "Weiter" }).click();
  return freigabe;
}

async function verbinden(page: Page, bank: FintsTestbank) {
  await anmelden(page, bank, "pushTAN 2.0");
  await expect(page.getByText(/Testbank verbunden/)).toBeVisible();
}

/** chipTAN optisch: Die Grafik läuft, lässt sich anhalten und verstellen und merkt sich die Breite; wer weniger Bewegung will, startet sie selbst */
async function flickergrafikPruefen(page: Page, bank: FintsTestbank) {
  Object.assign(bank.zustand, { scaBeiAnmeldung: true, flickercode: "0248A0120452019980812345678" });
  const freigabe = await anmelden(page, bank, "chipTAN manuell");
  const grafik = freigabe.getByRole("img", { name: "Flickergrafik für den TAN-Generator" });
  await expect(grafik).toBeVisible();
  const bild = () => grafik.evaluate((flaeche) => (flaeche as HTMLCanvasElement).toDataURL());
  const erstes = await bild();
  await expect.poll(bild).not.toBe(erstes);
  await freigabe.getByRole("button", { name: "Anhalten" }).click();
  await expect(freigabe.getByRole("button", { name: "Starten" })).toBeVisible();
  const breite = async () => (await grafik.boundingBox())!.width;
  const vorher = await breite();
  await freigabe.getByRole("button", { name: "Breiter" }).click();
  expect(await breite()).toBe(vorher + 20);
  expect(await axeVerstoesse(page), "Flickergrafik").toEqual([]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const ruhig = await anmelden(page, bank, "chipTAN manuell");
  await expect(ruhig.getByRole("button", { name: "Starten" })).toBeVisible();
  await expect.poll(breite).toBe(vorher + 20);
  await page.emulateMedia({ reducedMotion: null });
  Object.assign(bank.zustand, { scaBeiAnmeldung: false, flickercode: null });
}

async function vorbereiten(page: Page, empfaenger: string, iban: string, betrag: string) {
  await page.getByRole("button", { name: "Überweisung vorbereiten" }).click();
  await page.getByRole("menuitem", { name: "An einen Empfänger" }).click();
  const dialog = page.getByRole("dialog", { name: "Überweisung vorbereiten" });
  await dialog.getByLabel("Empfänger").fill(empfaenger);
  await dialog.getByLabel("IBAN").fill(iban);
  await dialog.getByLabel("Betrag in €").fill(betrag);
  await dialog.getByLabel("Verwendungszweck").fill("Rechnung 17");
  await dialog.getByRole("button", { name: "Vorbereiten" }).click();
  await expect(dialog).toBeHidden();
}

async function inDatenbank<T>(arbeit: (sql: ReturnType<typeof testClient>) => Promise<T>): Promise<T> {
  const url = databaseUrlFuer("ueberweisungen-senden");
  if (!new URL(url).pathname.endsWith("ueberweisungen_senden_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  const sql = testClient(url, { max: 1 });
  try {
    return await arbeit(sql);
  } finally {
    await sql.end();
  }
}

/** Als wäre die Person seit einer halben Stunde angemeldet */
const anmeldungAltern = () => inDatenbank((sql) => sql`update session set created_at = now() - interval '30 minutes'`);
const auftraegeInDatenbank = () => inDatenbank(async (sql) => (await sql`select 1 from openbuch_zahlungsauftraege`).length);

test("sendet eine Überweisung über FinTS: PIN, Namensabgleich, Freigabe, Antwort der Bank", async ({ page }) => {
  const bank = await startFintsTestbank({
    produktId: FINTS_PRODUKT_E2E,
    bankname: "Testbank",
    port: FINTS_SENDEN_PORT,
    konten: [{ iban: GIRO, nummer: "0000202051", name: "Girokonto" }],
    salden: { [GIRO]: { gebucht: "100,00", vorgemerkt: "-20,00", kreditlinie: "5000,00", verfuegbar: "5080,00" } },
    zahlungen: { auftraege: ["HKCCS", "HKCSE", "HKCCM", "HKCDB"], abgleich: { [BERTA]: { code: "RVMC", name: "Berta Handels GmbH" } } },
  });
  try {
    await einrichten(page);
    await flickergrafikPruefen(page, bank);
    await verbinden(page, bank);
    await gehe(page, "/einstellungen?bereich=bank");
    const stand = page.getByRole("region", { name: "Stand und Zugang" });
    await expect(stand).toContainText("5.080,00 €");
    await expect(stand).toContainText("Nimmt über FinTS an: Überweisungen, mit Termin, Sammelaufträge");
    await expect(stand).toContainText("PIN nicht gespeichert");

    // Aus, bis der Inhaber es einschaltet
    await gehe(page, "/ueberweisungen");
    await vorbereiten(page, "Berta", BERTA, "119");
    await vorbereiten(page, "Anna Meier", ANNA, "50");
    const formular = page.getByRole("form", { name: "SEPA-Überweisung erzeugen" });
    await expect(formular.getByRole("button", { name: "An die Bank senden …" })).toHaveCount(0);
    await gehe(page, "/ueberweisungen/einstellungen");
    const schalter = page.getByRole("form", { name: "Direkt an die Bank senden" });
    await schalter.getByRole("checkbox", { name: "Überweisungen über FinTS senden" }).check();
    await schalter.getByRole("button", { name: "Speichern" }).click();
    await expect(schalter.getByText(/Bestätige es, sonst bleibt das Senden aus/)).toBeVisible();
    await schalter.getByRole("checkbox", { name: "Ich betreibe OpenBuch für mein eigenes Unternehmen" }).check();
    await schalter.getByRole("button", { name: "Speichern" }).click();
    await expect(schalter.getByText("Gespeichert.")).toBeVisible();
    // Jeder Inhaber sieht auf der Übersicht, was sich an Bankzugang und Senden geändert hat, bis er es gelesen hat
    await gehe(page, "/");
    await expect(page.getByRole("region", { name: "Bankzugang eingerichtet" })).toContainText("Testbank");
    const eingeschaltet = page.getByRole("region", { name: "Senden an die Bank eingeschaltet" });
    await eingeschaltet.getByRole("button", { name: "Senden an die Bank eingeschaltet: gelesen" }).click();
    await expect(eingeschaltet).toBeHidden();

    await gehe(page, "/ueberweisungen");
    await formular.getByRole("checkbox", { name: "Berta, Rechnung 17 überweisen" }).check();
    await formular.getByRole("button", { name: "An die Bank senden …" }).click();
    const dialog = page.getByRole("dialog", { name: "An die Bank senden" });
    await expect(dialog.getByRole("region", { name: "Empfänger" })).toContainText("DE34 2005 0550 1234 5678 90");
    await dialog.getByRole("button", { name: "Jetzt senden" }).click();
    await expect(dialog).toContainText(`Sie geht an ${new URL(bank.url).host}`);
    await dialog.getByLabel("PIN", { exact: true }).fill("12345");
    await dialog.getByRole("button", { name: "Weiter" }).click();
    await expect(dialog).toContainText("Berta Handels GmbH");
    await expect(dialog.getByRole("button", { name: "Diesen Namen übernehmen" })).toBeVisible();
    expect(bank.zustand.zahlungen.ausgefuehrt).toHaveLength(0);
    expect(await axeVerstoesse(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Trotzdem senden" }).click();
    await dialog.getByRole("button", { name: "Freigegeben, weiter" }).click();
    await expect(dialog).toContainText("Noch nicht freigegeben.");
    bank.zustand.freigegeben = true;
    await dialog.getByRole("button", { name: "Freigegeben, weiter" }).click();
    await expect(dialog).toContainText("Die Bank hat den Auftrag angenommen.");
    expect(bank.zustand.zahlungen.ausgefuehrt).toMatchObject([{ iban: GIRO, zahlungen: [{ iban: BERTA, betrag: "119.00" }] }]);
    await dialog.getByRole("button", { name: "Schließen" }).click();
    await expect(formular).not.toContainText("Berta");

    // Bricht die Verbindung nach dem Senden ab, bleibt der Auftrag unklar und geht nicht noch einmal hinaus
    await formular.getByRole("checkbox", { name: "Anna Meier, Rechnung 17 überweisen" }).check();
    await formular.getByRole("button", { name: "An die Bank senden …" }).click();
    bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    // Ist die Anmeldung zu lange her, meldet man sich im selben Dialog noch einmal an; die Auswahl bleibt, vorher gibt es keinen Auftrag
    await anmeldungAltern();
    await dialog.getByRole("button", { name: "Jetzt senden" }).click();
    const anmeldung = dialog.getByRole("form", { name: "Noch einmal anmelden" });
    await expect(anmeldung).toContainText("gesendet ist noch nichts");
    expect(await auftraegeInDatenbank()).toBe(1);
    expect(await axeVerstoesse(page)).toEqual([]);
    await anmeldung.getByLabel("Passwort").fill("falsch-falsch-falsch");
    await anmeldung.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(anmeldung).toContainText("E-Mail-Adresse oder Passwort stimmen nicht.");
    await anmeldung.getByLabel("Passwort").fill(USER.password);
    await anmeldung.getByRole("button", { name: "Anmelden", exact: true }).click();
    await dialog.getByLabel("PIN", { exact: true }).fill("12345");
    await dialog.getByRole("button", { name: "Weiter" }).click();
    await expect(dialog).toContainText("Unklar, ob die Bank ausführt.");
    await dialog.getByRole("button", { name: "Schließen" }).click();
    await page.getByRole("navigation", { name: "Bereiche der Überweisungen" }).getByRole("link", { name: "An die Bank" }).click();
    await warteAufSeite(page);
    const auftraege = page.getByRole("region", { name: "Aufträge", exact: true });
    await expect(auftraege.locator(".table-row", { hasText: "Berta" })).toContainText("Von der Bank angenommen");
    await expect(auftraege.locator(".table-row", { hasText: "Berta" })).toContainText("Freigegeben von");
    await auftraege.locator(".table-row", { hasText: "Anna Meier" }).getByRole("button", { name: "Klären …" }).click();
    const klaeren = page.getByRole("dialog", { name: "Hat die Bank ausgeführt?" });
    await klaeren.getByRole("button", { name: "Nicht ausgeführt" }).click();
    await expect(klaeren).toContainText("Rufe zuerst am");
    await page.keyboard.press("Escape");
    expect(bank.zustand.zahlungen.ausgefuehrt).toHaveLength(2);
    await ohneAxeVerstoesse(page, ["/ueberweisungen/bank", "/ueberweisungen/einstellungen"]);
  } finally {
    await bank.schliessen();
  }
});
