import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { currentDay, day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import {
  axeVerstoesse,
  bestaetigen,
  CUSTOMERS,
  durchlaufSeite,
  einrichten,
  kontaktAnlegen,
  rechnungFestschreiben,
  weitereAngabenOeffnen,
} from "./einrichtung.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";

/*
 * Mahnlauf in eigener Firma: Mahnplan einstellen, die fällige Zahlungserinnerung freigeben, sie an der Rechnung mit Grund zurücknehmen,
 * und einen Kunden aus dem Lauf nehmen. Höhere Stufen, Zinsen, gemeinsame E-Mails und den automatischen Versand prüft mahnlauf.test.ts.
 */

const DURCHLAUF = "mahnlauf" satisfies Durchlauf;
const KUNDE = CUSTOMERS[0]!;
const EMAIL = "buchhaltung@kunde.example";

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
let rechnung: string;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  await kontaktAnlegen(page, KUNDE);
  // Port 1 auf dem eigenen Rechner: kein Mailserver, der Versand scheitert sofort und sichtbar
  await gehe(page, "/einstellungen?bereich=email");
  const zugang = page.getByRole("form", { name: "E-Mail-Versand" });
  await zugang.getByLabel("SMTP-Server", { exact: true }).fill("127.0.0.1");
  await zugang.getByLabel("Port", { exact: true }).fill("1");
  await zugang.getByLabel("Benutzername", { exact: true }).fill("max");
  await zugang.getByLabel("Passwort", { exact: true }).fill("geheim");
  await zugang.getByLabel("Absender", { exact: true }).fill("rechnung@mustermann.example");
  await zugang.getByLabel("Erinnerungen an", { exact: true }).fill("max@mustermann.example");
  await sitzungAuffrischen(DURCHLAUF);
  await zugang.getByRole("button", { name: "Speichern" }).click();
  await expect(zugang.getByRole("status")).toHaveText("E-Mail-Zugang gespeichert.");
});

test.afterAll(async () => {
  await page?.context().close();
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

test("Mahnplan einstellen: Stufen, Lücke und fehlender Basiszinssatz, der Plan bleibt gespeichert", async () => {
  await gehe(page, "/einstellungen?bereich=rechnungen");
  const plan = page.getByRole("form", { name: "Mahnplan" });
  const stufe = (name: string) => plan.getByRole("group", { name, exact: true });
  await stufe("1. Mahnung").getByLabel("Im Mahnlauf").selectOption("zur Freigabe vorbereiten");
  await expect(plan.getByText("„1. Mahnung“ folgt nur auf „Zahlungserinnerung“.")).toBeVisible();
  await stufe("Zahlungserinnerung").getByLabel("Im Mahnlauf").selectOption("zur Freigabe vorbereiten");
  await expect(plan.getByText("folgt nur auf")).toHaveCount(0);
  await stufe("1. Mahnung").getByLabel("Verzugszinsen").check();
  await expect(plan.getByText("Für Verzugszinsen fehlt der Basiszinssatz")).toBeVisible();
  await stufe("1. Mahnung").getByLabel("Verzugszinsen").uncheck();
  await stufe("Letzte Mahnung").getByLabel("Im Mahnlauf").selectOption("automatisch senden");
  await expect(plan.getByText("ohne Rückfrage an den Kunden")).toBeVisible();
  await stufe("Letzte Mahnung").getByLabel("Im Mahnlauf").selectOption("nicht im Mahnlauf");

  await stufe("Zahlungserinnerung").getByLabel("Tage nach Fälligkeit").fill("bald");
  await plan.getByRole("button", { name: "Speichern" }).click();
  await expect(stufe("Zahlungserinnerung").getByLabel("Tage nach Fälligkeit")).toBeFocused();
  await stufe("Zahlungserinnerung").getByLabel("Tage nach Fälligkeit").fill("5");
  await plan.getByRole("button", { name: "Speichern" }).click();
  await expect(plan.getByRole("status")).toHaveText("Mahnplan gespeichert.");
  expect(await axeVerstoesse(page)).toEqual([]);

  await gehe(page, "/einstellungen?bereich=rechnungen");
  await expect(stufe("Zahlungserinnerung").getByLabel("Tage nach Fälligkeit")).toHaveValue("5");
  await expect(stufe("1. Mahnung").getByLabel("Im Mahnlauf")).toHaveValue("vorbereiten");
});

test("Freigeben und zurücknehmen: Die Mahnung bleibt mit Grund stehen und zählt nicht mehr", async () => {
  test.setTimeout(120_000);
  await rechnungFestschreiben(page, { customer: `${KUNDE.name} · ${KUNDE.city}`, date: day(-30), lines: [["Lagerkonzept", "1", "500,00"]], gross: "595,00" });
  rechnung = new URL(page.url()).pathname;
  // Der Durchlauf hat weder Mailserver noch Bank: Adresse, gesendete Rechnung und Abruf von heute (nicht vom Bezugstag) stehen nur in der Datenbank
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`update contacts set email = ${EMAIL}, kommunikation = '[]'`;
    await sql`insert into mail_log (kind, recipient, invoice_id, subject, ok) values ('rechnung', ${EMAIL}, ${rechnung.split("/").pop()!}, 'Rechnung', true)`;
    await sql`with konto as (insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000') returning id)
      insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
      select id, 'Abruf', ${"0".repeat(64)}, 'camt053', ${day(-30)}, ${currentDay()}, 0, 1 from konto`;
  } finally {
    await sql.end();
  }
  // Automatisch senden fragt vor dem Speichern nach und sagt, was gleich hinausginge
  await gehe(page, "/einstellungen?bereich=rechnungen");
  const plan = page.getByRole("form", { name: "Mahnplan" });
  const erinnerung = plan.getByRole("group", { name: "Zahlungserinnerung", exact: true }).getByLabel("Im Mahnlauf");
  await erinnerung.selectOption("automatisch senden");
  await plan.getByRole("button", { name: "Speichern" }).click();
  const frage = page.getByRole("dialog", { name: "Mahnungen automatisch senden?" });
  await expect(frage).toContainText("eine E-Mail");
  expect(await axeVerstoesse(page)).toEqual([]);
  await frage.getByRole("button", { name: "Abbrechen" }).click();
  await gehe(page, "/einstellungen?bereich=rechnungen");
  await expect(erinnerung).toHaveValue("vorbereiten");

  await gehe(page, "/rechnungen/mahnwesen/freigeben");
  const vorbereitet = page.getByRole("region", { name: "Vorbereitet (1)" });
  await expect(vorbereitet).toContainText("Zahlungserinnerung");
  await expect(vorbereitet).toContainText(EMAIL);
  await vorbereitet.getByRole("button", { name: "Eine Zahlungserinnerung senden" }).click();
  await expect(page.getByRole("dialog")).toContainText("10 Tage");
  await bestaetigen(page, "Senden");
  await expect(page.getByRole("region", { name: "Nicht gesendet (1)" })).toContainText(KUNDE.name);

  await gehe(page, rechnung);
  const mahnungen = page.getByRole("region", { name: "Mahnungen" });
  await mahnungen.getByRole("button", { name: "Zurücknehmen" }).click();
  const dialog = page.getByRole("dialog", { name: "Mahnung zurücknehmen" });
  await dialog.getByRole("button", { name: "Zurücknehmen" }).click();
  await expect(dialog.getByLabel("Grund")).toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel("Grund").fill("Zahlung lag schon vor");
  await dialog.getByRole("button", { name: "Zurücknehmen" }).click();
  await expect(mahnungen).toContainText("Zahlung lag schon vor");
  await expect(mahnungen.getByRole("link", { name: "Zahlungserinnerung erstellen" })).toBeVisible();
  await mahnungen.getByRole("button", { name: "Kunden informieren" }).click();
  const formular = mahnungen.getByRole("form", { name: "Kunden über die Rücknahme informieren" });
  await expect(formular.getByLabel("Betreff", { exact: true })).toHaveValue(/^Zahlungserinnerung zur Rechnung .+ zurückgenommen$/);
  await expect(formular.getByLabel("Text", { exact: true })).not.toHaveValue(/schon vor|\{/);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Am Kunden gilt der eigene Mahnplan vor dem der Firma", async () => {
  // Nach der Rücknahme beginnt die Rechnung wieder mit der Zahlungserinnerung
  await gehe(page, "/rechnungen/mahnwesen/freigeben");
  await expect(page.getByRole("region", { name: "Vorbereitet (1)" })).toContainText(KUNDE.name);
  await gehe(page, "/kontakte");
  await page.getByRole("link", { name: KUNDE.name }).first().click();
  await weitereAngabenOeffnen(page);
  await page.getByRole("button", { name: "Mahnplan ändern" }).click();
  const dialog = page.getByRole("dialog", { name: "Mahnplan des Kunden" });
  await expect(dialog).toContainText("Zahlungserinnerung und 1. Mahnung zur Freigabe");
  await dialog.getByLabel("Für diesen Kunden gilt").selectOption("nicht im Mahnlauf");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Mahnlauf: nicht im Mahnlauf")).toBeVisible();
  await gehe(page, "/rechnungen/mahnwesen/freigeben");
  await expect(page.getByText("Zurzeit wartet keine Mahnung auf deine Freigabe.")).toBeVisible();
});
