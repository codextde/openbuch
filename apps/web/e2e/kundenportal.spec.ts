import { type Browser, expect, type Page, test } from "@playwright/test";
import { axeVerstoesse, bestaetigen, CUSTOMERS, durchlaufSeite, einrichten, kontaktAnlegen, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufHydrierung, warteAufSeite } from "./warten.ts";

/*
 * Kundenportal in eigener Firma (Durchlauf „kundenportal“): einschalten, Angebot mit Kundenlink, der Kunde öffnet es ohne Konto in
 * einem eigenen Browser mit der Postleitzahl und nimmt es an, ein zweites unterschreibt er vor Ort, am Ende ist der Link zurückgezogen.
 * Grenzen, Verbraucherrechte und E-Mails prüfen die Tests neben dem Modul (modules/kundenportal).
 */

const KUNDE = CUSTOMERS[0]!;

async function angebotFestschreiben(page: Page, bezeichnung: string): Promise<string> {
  await gehe(page, "/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill(bezeichnung);
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("1000");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).toContainText("Offen", { timeout: 30_000 });
  return page.url();
}

/** Browser des Kunden: ohne Sitzung des Inhabers */
async function kundenseite(browser: Browser, url: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
  const page = await context.newPage();
  await page.goto(url);
  await warteAufHydrierung(page);
  return page;
}

async function unterschreiben(page: Page): Promise<void> {
  const feld = page.locator(".unterschrift-feld svg");
  await feld.scrollIntoViewIfNeeded();
  const { x, y } = (await feld.boundingBox())!;
  await page.mouse.move(x + 20, y + 90);
  await page.mouse.down();
  await page.mouse.move(x + 90, y + 30, { steps: 8 });
  await page.mouse.move(x + 180, y + 110, { steps: 8 });
  await page.mouse.up();
}

test("Kunde öffnet ein Angebot über den Link, nimmt es an und unterschreibt ein zweites vor Ort", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, pageErrors } = await durchlaufSeite(browser);
  await einrichten(page);
  await kontaktAnlegen(page, KUNDE);

  await gehe(page, "/einstellungen/kundenportal");
  await page.getByLabel("Kundenportal einschalten").check();
  await page.getByRole("form", { name: "Kundenlinks" }).getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Kundenportal gespeichert.")).toBeVisible();
  const belehrung = page.getByRole("form", { name: "Widerrufsbelehrung" });
  await belehrung.getByRole("button", { name: "Muster für Dienstleistungen" }).click();
  await expect(belehrung.getByLabel("Text")).toHaveValue(/binnen vierzehn Tagen/);
  await belehrung.getByRole("button", { name: "Text speichern" }).click();
  await expect(belehrung.getByText("Widerrufsbelehrung gespeichert.")).toBeVisible();

  const angebotUrl = await angebotFestschreiben(page, "Workshop");
  await page.getByRole("button", { name: "Link kopieren" }).click();
  const link = await page.getByLabel("Neuer Link").inputValue();
  expect(link).toMatch(/\/k\/p[\w-]{43}$/);

  const kunde = await kundenseite(browser, link);
  await kunde.getByLabel("Postleitzahl").fill("99999");
  await kunde.getByRole("button", { name: "Öffnen" }).click();
  await expect(kunde.getByRole("alert")).toContainText("Das stimmt nicht, oder der Link ist ungültig.");
  await kunde.getByLabel("Postleitzahl").fill(KUNDE.zip);
  await kunde.getByRole("button", { name: "Öffnen" }).click();
  await expect(kunde.getByRole("heading", { name: "Angebot annehmen" })).toBeVisible();
  await expect(kunde.getByText("1.190,00\u00a0€").first()).toBeVisible();
  expect(await axeVerstoesse(kunde)).toEqual([]);
  expect(await kunde.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // Ohne E-Mail-Zugang gibt es keine Bestätigung, die ein Verbraucher braucht
  await kunde.getByLabel("Privatperson").check();
  await expect(kunde.getByText("Als Privatperson nehmen Sie das Angebot bitte direkt beim Anbieter an.")).toBeVisible();
  await kunde.getByLabel("Unternehmen").check();
  await kunde.getByLabel("Ihr Vor- und Nachname").fill("Nora Nord");
  await kunde.getByLabel("E-Mail für die Bestätigung").fill("nora@nordwerk.example");
  await kunde.getByRole("button", { name: "Angebot verbindlich annehmen" }).click();
  await expect(kunde.getByText(/Nora Nord hat das Angebot am .+ angenommen\./)).toBeVisible();
  const bestaetigung = await kunde.request.get(`${link.replace("/k/", "/api/k/")}/datei/annahme`);
  expect(bestaetigung.headers()["content-type"]).toBe("application/pdf");

  await gehe(page, new URL(angebotUrl).pathname);
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).toContainText("Angenommen");
  await expect(page.getByRole("region", { name: "Online angenommen" })).toContainText("Nora Nord");

  await page.getByRole("button", { name: "Zurückziehen" }).click();
  await bestaetigen(page, "Zurückziehen");
  await expect(page.getByText("Der Link ist zurückgezogen.")).toBeVisible();
  await kunde.reload();
  await expect(kunde.getByRole("heading", { name: "Link nicht mehr gültig" })).toBeVisible();
  await kunde.context().close();

  const zweites = await angebotFestschreiben(page, "Wartung");
  const vorOrt = `/unterschreiben/${zweites.split("/").at(-1)}`;
  await ohneAxeVerstoesse(page, [new URL(zweites).pathname, vorOrt]);
  await gehe(page, vorOrt);
  await page.getByLabel("Unternehmen").check();
  await page.getByLabel("Ihr Vor- und Nachname").fill("Nora Nord");
  await page.getByRole("button", { name: "Angebot verbindlich annehmen" }).click();
  await expect(page.getByText("Unterschreiben Sie im Feld.")).toBeVisible();
  await unterschreiben(page);
  await page.getByRole("button", { name: "Angebot verbindlich annehmen" }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: "Vor Ort unterschrieben" })).toContainText("Nora Nord, Hamburg");
  expect(pageErrors).toEqual([]);
  await page.context().close();
});
