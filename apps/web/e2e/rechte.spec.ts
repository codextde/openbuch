import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";
import { angemeldet, anmelden, type Person, zugangAktion, zugangEntfernen, zugangMitRechten } from "./zugaenge.ts";

/*
 * Rechte je Person: Der Inhaber lädt Mitarbeiter mit einer Vorlage ein; sie sehen nur ihre Seiten, der Server lehnt den Rest
 * ab. Jede Seite im Menü einer Vorlage lädt ohne eine verweigerte Anfrage; so fällt eine Funktion auf, deren Bereich fehlt.
 */

test.use({ storageState: SESSION });

const person = (name: string): Person => ({
  name,
  email: `${name.toLowerCase().replaceAll("ü", "ue").replaceAll(" ", ".")}@example.com`,
  password: "mitarbeiter-passwort-e2e",
});

/** Sammelt Anfragen, die der Server ablehnt oder an denen er scheitert */
function verweigerteAnfragen(page: Page): string[] {
  const verweigert: string[] = [];
  page.on("response", (antwort) => {
    if ([401, 403, 500].includes(antwort.status())) verweigert.push(`${new URL(page.url()).pathname}: ${antwort.status()} ${antwort.url().slice(0, 160)}`);
  });
  return verweigert;
}

/** Adressen im Menü der Seite */
async function menue(page: Page) {
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await expect(nav.getByRole("link", { name: "Mein Zugang" })).toBeVisible();
  const links = await nav.locator("a[href^='/']").evaluateAll((alle) => alle.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
  // Die Marke führt nach „/“ und von dort auf die eigene Startseite
  return [...new Set(links)].filter((link) => link !== "/");
}

const VORLAGEN = [
  { vorlage: "Belege einreichen", sieht: ["/belege"], nicht: ["/rechnungen", "/bank", "/lohn", "/einstellungen", "/auswertungen"] },
  { vorlage: "Büro", sieht: ["/rechnungen", "/belege", "/kontakte"], nicht: ["/bank", "/lohn", "/einstellungen", "/auswertungen"] },
  { vorlage: "Buchhaltung", sieht: ["/rechnungen", "/belege", "/bank", "/kasse", "/auswertungen", "/umsatzsteuer"], nicht: ["/lohn", "/lastschriften"] },
  { vorlage: "Nur lesen", sieht: ["/rechnungen", "/belege", "/bank", "/auswertungen"], nicht: ["/lohn"] },
  // Die Einstellungen zeigen dem Lohn nur seine eigenen Karten
  { vorlage: "Lohn", sieht: ["/lohn", "/einstellungen"], nicht: ["/rechnungen", "/belege", "/bank", "/auswertungen"] },
];

for (const { vorlage, sieht, nicht } of VORLAGEN)
  test(`${vorlage}: jede Seite im Menü lädt, andere leiten um`, async ({ page: owner, browser }) => {
    test.setTimeout(300_000);
    const wer = person(`Vorlage ${vorlage}`);
    const { context, page } = await zugangMitRechten(owner, browser, wer, "Mitarbeiter", vorlage);
    const verweigert = verweigerteAnfragen(page);
    const seiten = await menue(page);
    expect(seiten).toEqual(expect.arrayContaining(sieht));
    for (const seite of nicht) expect(seiten, seite).not.toContain(seite);
    for (const seite of seiten) {
      await page.goto(seite, { waitUntil: "networkidle" });
      // Die Umsatzsteuer führt weiter in den fälligen Zeitraum
      expect(`${new URL(page.url()).pathname}/`, seite).toMatch(new RegExp(`^${seite}/`));
      await expect(page.getByRole("heading", { level: 1 }).first(), seite).toBeVisible();
      await expect(page.getByText("Dafür fehlt deinem Zugang das Recht"), seite).toHaveCount(0);
    }
    expect(verweigert).toEqual([]);
    for (const seite of nicht) {
      await page.goto(seite);
      expect(new URL(page.url()).pathname, seite).not.toBe(seite);
    }
    await context.close();
    await gehe(owner, "/einstellungen?bereich=sicherheit");
    await zugangEntfernen(owner, wer.name);
  });

test("Rechte einzeln ändern: gilt sofort, beendet die Sitzung", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  const kim = person("Kim Beispiel");
  const { context, page } = await zugangMitRechten(owner, browser, kim, "Mitarbeiter", "Belege einreichen");
  await expect(page).toHaveURL(/\/belege(\?|$)/);
  expect((await page.request.get("/api/bankbeleg/00000000-0000-4000-8000-000000000000")).status()).toBe(403);

  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await sitzungAuffrischen();
  await zugangAktion(owner, kim.name, "Rechte ändern");
  const dialog = owner.getByRole("dialog", { name: `Rechte von ${kim.name}` });
  await expect(dialog.getByRole("combobox", { name: "Rechte", exact: true })).toHaveText("Belege einreichen");
  for (const [bereich, stufe] of [
    ["Bank", "Ansehen"],
    ["Einstellungen", "Bearbeiten"],
    ["Zugänge verwalten", "Erlaubt"],
  ] as const) {
    await dialog.getByRole("combobox", { name: bereich, exact: true }).click();
    await owner.getByRole("option", { name: stufe, exact: true }).click();
  }
  await expect(dialog.getByRole("combobox", { name: "Rechte", exact: true })).toHaveText("Einzeln festlegen");
  await dialog.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(owner.getByText(`Rechte von ${kim.name} geändert.`)).toBeVisible();
  await expect(owner.locator(".history-row", { hasText: kim.email }).first()).toContainText("Eigene Rechte");

  await page.goto("/belege");
  await page.waitForURL(/\/login/);
  await anmelden(page, kim);
  await angemeldet(page);
  await gehe(page, "/bank");
  await expect(page.getByText("Du kannst diese Seite nur ansehen.")).toBeVisible();

  // Jeder Bereich der Einstellungen, den er öffnen darf, lädt ohne verweigerte Anfrage
  const verweigert = verweigerteAnfragen(page);
  await gehe(page, "/einstellungen");
  const bereiche = await page.locator(".settings-nav a").evaluateAll((alle) => alle.map((a) => (a as HTMLAnchorElement).getAttribute("href")!));
  expect(bereiche).toEqual(expect.arrayContaining(["/einstellungen?bereich=rechnungen", "/einstellungen?bereich=sicherheit"]));
  for (const bereich of bereiche) {
    await page.goto(bereich, { waitUntil: "networkidle" });
    await expect(page.locator(".settings-content .card").first(), bereich).toBeVisible();
  }
  expect(verweigert).toEqual([]);
  await context.close();
  await zugangEntfernen(owner, kim.name);
});
