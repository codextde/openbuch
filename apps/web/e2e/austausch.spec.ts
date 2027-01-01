import { expect, test } from "@playwright/test";
import { BELEG_GRUNDBESTAND, firstLink, SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";
import { waehle, zugangEntfernen, zugangMitRechten } from "./zugaenge.ts";

/*
 * Austausch mit der Steuerberatung: Der Inhaber fragt am Beleg, die Steuerberatung sieht die Frage auf ihrer Startseite und
 * antwortet, der Inhaber findet die Antwort auf der Übersicht und schließt sie. Ihre Export-Empfehlung ist bei ihm vorgewählt.
 */

test.use({ storageState: SESSION });

const KANZLEI = { name: "Kanzlei Austausch", email: "austausch@example.com", password: "kanzlei-passwort-e2e" };

test("Frage am Beleg, Antwort der Steuerberatung, Empfehlung für den Export", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  const { context, page } = await zugangMitRechten(owner, browser, KANZLEI, "Steuerberatung", "Liest nur");
  await expect(page).toHaveURL(/\/steuerberatung$/);

  const beleg = await firstLink(owner, BELEG_GRUNDBESTAND, /^\/belege\/[0-9a-f-]{36}$/);
  await gehe(owner, beleg!);
  const karte = owner.getByRole("region", { name: "Rückfragen" });
  await karte.getByRole("button", { name: "Frage an die Steuerberatung" }).click();
  await karte.getByRole("textbox").fill("Ganz absetzbar oder nur anteilig?");
  await karte.getByRole("button", { name: "Frage stellen" }).click();
  await expect(karte.getByText("Wartet auf die Steuerberatung")).toBeVisible();

  await gehe(page, "/steuerberatung");
  await page.getByRole("link", { name: "1 Frage wartet auf deine Antwort" }).click();
  await expect(page.getByText("Ganz absetzbar oder nur anteilig?")).toBeVisible();
  await page.getByRole("button", { name: "Antworten" }).click();
  await page.getByRole("textbox", { name: "Antwort" }).fill("Ganz, es ist nur betrieblich genutzt.");
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Wartet auf die Firma")).toBeVisible();

  await gehe(page, "/steuerberatung");
  await waehle(page, "Datei", "DATEV-Buchungsstapel");
  await waehle(page, "Umsatzsteuer", "mit Steuerschlüssel");
  await page.getByRole("textbox", { name: "Hinweis an den Mandanten" }).fill("Bitte bis zum fünften.");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Empfehlung gespeichert.")).toBeVisible();

  await gehe(owner, "/");
  // Zum Jahreswechsel stehen mehr Fristen davor, dann liegt die Frage unter „weitere“
  const weitere = owner.getByRole("button", { name: /^\d+ weitere$/ });
  if (await weitere.isVisible()) await weitere.click();
  await expect(owner.getByText("1 Frage der Steuerberatung")).toBeVisible();
  await gehe(owner, "/austausch");
  await expect(owner.getByText("Ganz, es ist nur betrieblich genutzt.")).toBeVisible();
  await owner.getByRole("button", { name: "Als erledigt vermerken" }).click();
  await expect(owner.getByText("Keine offenen Fragen.")).toBeVisible();
  await gehe(owner, "/einstellungen?bereich=export");
  await expect(owner.getByText("Bitte bis zum fünften.").first()).toBeVisible();

  await context.close();
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await zugangEntfernen(owner, KANZLEI.name);
});
