import { expect, test } from "@playwright/test";
import { currentYear, SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/*
 * Karten der Übersicht mit den Daten aus dem Grundbestand: Geschäftsentwicklung, Konten, offene Arbeit und ausgeblendete Beträge. Die Beträge
 * selbst prüfen geschaeftsentwicklung.test.ts und offene-arbeit.test.ts. Der Belegupload läuft bis vor das Senden, damit der Bestand bleibt.
 */

test.use({ storageState: SESSION });

test("Geschäftsentwicklung wechselt Jahr und Berechnung und merkt sich die Berechnung", async ({ page }) => {
  await gehe(page, "/");
  const karte = page.getByRole("region", { name: "Geschäftsentwicklung" });
  await expect(karte.getByRole("group", { name: new RegExp(`^Säulendiagramm: Einnahmen und Ausgaben je Monat ${YEAR}, brutto`) })).toBeVisible();
  await karte.getByRole("combobox", { name: "Berechnung" }).selectOption("leistung-netto");
  await expect(karte.getByText(/^Es zählt der Tag der Leistung/)).toBeVisible();
  await expect(karte.getByRole("group", { name: /ohne Umsatzsteuer in Euro$/ })).toBeVisible();
  // Anfang Januar steht die Karte schon auf dem letzten Jahr, dann geht es ins laufende
  const neuesJahr = YEAR < currentYear();
  await expect(karte.getByRole("button", { name: neuesJahr ? "Letztes Jahr" : "Dieses Jahr" })).toHaveAttribute("aria-pressed", "true");
  await karte.getByRole("button", { name: neuesJahr ? "Dieses Jahr" : "Letztes Jahr" }).click();
  await expect(karte.getByText(neuesJahr ? new RegExp(`^${YEAR + 1}, bis `) : `${YEAR - 1}, bis 31.12.${YEAR - 1}`)).toBeVisible();

  await page.reload();
  await expect(karte.getByRole("combobox", { name: "Berechnung" })).toHaveValue("leistung-netto");
  const gemerkt = page.waitForResponse((antwort) => antwort.request().method() === "POST" && antwort.url().includes("/_serverFn/"));
  await karte.getByRole("combobox", { name: "Berechnung" }).selectOption("bwa");
  await gemerkt;
  await expect(karte.getByRole("link", { name: "BWA öffnen" })).toHaveAttribute("href", /\/auswertungen\/bwa\?.*zeitraum=jahr/);
});

test("Offene Arbeit führt zu den Posten, der Beleg lässt sich von hier hochladen", async ({ page }) => {
  await gehe(page, "/");
  const arbeit = page.getByRole("region", { name: "Offene Arbeit" });
  await expect(arbeit.getByRole("link").first()).toBeVisible();
  const main = page.getByRole("main");
  const [auswahl] = await Promise.all([page.waitForEvent("filechooser"), main.getByRole("button", { name: "Beleg hochladen" }).click()]);
  expect(auswahl.isMultiple()).toBe(true);
  await main.getByRole("link", { name: "Neues Angebot" }).click();
  await expect(page).toHaveURL(/\/angebote\/neu$/);
});

test("Beträge ausblenden: Schalter und Tastenkürzel, bleibt nach dem Neuladen, am Handy bedienbar", async ({ page }) => {
  const verdeckt = () => page.evaluate(() => [...(CSS.highlights.get("privat") ?? [])].map((stelle) => stelle.toString()));
  await gehe(page, "/");
  const schalter = page.getByRole("button", { name: "Beträge ausblenden" });
  await expect(schalter).toHaveAttribute("aria-pressed", "false");
  await schalter.click();
  await expect(schalter).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await verdeckt()).length).toBeGreaterThan(3);
  expect((await verdeckt()).every((text) => /^[-+−–]?[\d.]+(,\d+)?$/.test(text))).toBe(true);

  // Diagramm: keine Werte an der Achse, der Tooltip ist verdeckt, sobald er steht
  const diagramm = page.getByRole("region", { name: "Geschäftsentwicklung" }).locator(".chart");
  await expect(diagramm.locator(".tick").first()).toHaveCSS("fill", "rgba(0, 0, 0, 0)");
  await diagramm.locator(".month").nth(2).hover();
  const betraege = diagramm.locator(".chart-tooltip strong");
  await expect(betraege).toHaveCount(2);
  const sichtbar = (selektor: string) =>
    page.evaluate((s) => {
      const stellen = [...(CSS.highlights.get("privat") ?? [])] as Range[];
      return [...document.querySelectorAll(s)]
        .filter((e) => {
          const verdeckt = stellen.filter((r) => e.contains(r.startContainer)).map((r) => r.toString());
          return /\d/.test(verdeckt.reduce((rest, teil) => rest.replace(teil, ""), e.textContent ?? ""));
        })
        .map((e) => e.textContent);
    }, selektor);
  await expect.poll(() => sichtbar(".chart-tooltip strong")).toEqual([]);

  // Zwölf Monate stehen in ganzen Euro ohne Zeichen
  await gehe(page, `/auswertungen/bwa/ansichten?ansicht=jahr&jahr=${YEAR}&zeitraum=m12`);
  await expect(page.getByRole("cell", { name: /^[\d.]{3,}$/ }).first()).toBeVisible();
  await expect.poll(() => sichtbar(".plan-tabelle td")).toEqual([]);

  await gehe(page, "/auswertungen");
  await expect(page.locator("html")).toHaveAttribute("data-privat", "an");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(async () => (await verdeckt()).length).toBeGreaterThan(3);
  await page.setViewportSize(HANDY);
  expect(await axeVerstoesse(page)).toEqual([]);
  await expect(schalter).toBeVisible();
  await page.keyboard.press("Control+.");
  await expect(schalter).toHaveAttribute("aria-pressed", "false");
  expect(await verdeckt()).toEqual([]);
});
