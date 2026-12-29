import { expect, test } from "@playwright/test";
import { direktBuchen, umsatzWaehlen } from "./bank-panel.ts";
import { SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";
import { waehle } from "./zugaenge.ts";

/*
 * Ein Umsatz ohne bekannten Grund geht als „Zu klären“ durch den Austausch und zurück in die Bank; ein Storno
 * bekommt einen Grund, und beides steht im Änderungsprotokoll, dazu die eigene Anmeldung.
 */

test.use({ storageState: SESSION });

test("„Zu klären“ buchen, unter Austausch finden und neu zuordnen", async ({ page }) => {
  // Der Umsatz, den der Grundbestand offen lässt; am Ende ist er es wieder
  await gehe(page, "/bank?filter=alle");
  await umsatzWaehlen(page.locator(".tx-row", { hasText: "Rheinpixel GmbH" }));
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel).toContainText("Rheinpixel GmbH");
  await direktBuchen(panel);
  await panel.getByLabel("Buchen als").selectOption("zuKlaeren");
  await expect(panel.getByText(/fehlt aber in Gewinn und Umsatzsteuer/)).toBeVisible();
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Aufheben" })).toBeVisible();

  await gehe(page, "/austausch");
  const zeile = page.getByRole("region", { name: "Zu klären" }).getByRole("article", { name: /^Rheinpixel GmbH vom/ });
  await expect(zeile).toContainText("1.725,50");
  await zeile.getByRole("button", { name: "Neu zuordnen" }).click();
  await page.waitForURL(/\/bank\?.*umsatz=/);
  await expect(panel).toContainText("Rheinpixel GmbH");
  await gehe(page, "/austausch");
  await expect(page.getByRole("article", { name: /^Rheinpixel GmbH vom/ })).toHaveCount(0);
});

test("Grund eines Stornos und Anmeldung im Änderungsprotokoll", async ({ page }) => {
  await gehe(page, "/buchungen/neu");
  const formular = page.getByRole("form", { name: "Manuelle Buchung" });
  await formular.getByLabel("Buchungstext").fill("Umbuchung aus Versehen");
  await formular.getByLabel("Konto Zeile 1").fill("2150");
  await formular.getByLabel("Soll Zeile 1").fill("12,00");
  await formular.getByLabel("Konto Zeile 2").fill("2660");
  await formular.getByLabel("Haben Zeile 2").fill("12,00");
  await formular.getByRole("button", { name: "Buchen" }).click();
  await page
    .getByRole("row", { name: /Umbuchung aus Versehen/ })
    .getByRole("button", { name: "Buchungszeilen anzeigen" })
    .click();
  await page.getByRole("button", { name: "Umbuchung aus Versehen stornieren" }).click();
  const rueckfrage = page.getByRole("dialog", { name: "Buchung „Umbuchung aus Versehen“ stornieren?" });
  await rueckfrage.getByRole("combobox", { name: "Grund (optional)" }).click();
  await page.getByRole("option", { name: "Anderer Grund" }).click();
  await rueckfrage.getByLabel("Welcher?").fill("Gehört in das Vorjahr");
  await rueckfrage.getByRole("button", { name: "Stornieren" }).click();
  await expect(page.getByText("Gehört in das Vorjahr")).toBeVisible();

  await gehe(page, "/einstellungen?bereich=betrieb");
  await page.getByRole("link", { name: "Protokoll ansehen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Änderungsprotokoll");
  await waehle(page, "Bereich", "Buchhaltung");
  const eintrag = page.getByRole("row", { name: /Grund eines Stornos angelegt/ }).first();
  await expect(eintrag).toContainText("Max Mustermann");
  await eintrag.getByRole("button", { name: /^Vergleich/ }).click();
  const vergleich = page.getByRole("dialog", { name: "Grund eines Stornos angelegt" });
  await expect(vergleich.getByRole("row", { name: /^Grund / })).toContainText("Gehört in das Vorjahr");
  await vergleich.getByRole("button", { name: "Schließen" }).click();
  await expect(vergleich).toHaveCount(0);

  const csv = await page.request.get((await page.getByRole("link", { name: "Als CSV herunterladen" }).getAttribute("href"))!);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("Gehört in das Vorjahr");

  await page.getByRole("link", { name: "Anmeldungen" }).click();
  await expect(page.getByRole("row", { name: /Max Mustermann/ }).first()).toBeVisible();
  const schalter = page.getByRole("checkbox", { name: /IP-Adresse jeder Anmeldung speichern/ });
  // Der Haken folgt erst der Antwort des Servers
  await schalter.click();
  await expect(page.getByRole("columnheader", { name: "IP-Adresse" })).toBeVisible();
  await schalter.click();
  await expect(page.getByRole("columnheader", { name: "IP-Adresse" })).toHaveCount(0);
});
