import { expect, test } from "@playwright/test";
import { direktBuchen } from "./bank-panel.ts";
import { currentDay, SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";
import { waehle } from "./zugaenge.ts";

/*
 * Ein Umsatz ohne bekannten Grund geht als „Zu klären“ durch den Austausch und zurück in die Bank; ein Storno in der Kasse
 * bekommt einen Grund, und beides steht im Änderungsprotokoll, dazu die eigene Anmeldung.
 */

test.use({ storageState: SESSION });

test("„Zu klären“ buchen, unter Austausch finden und neu zuordnen", async ({ page }) => {
  await gehe(page, "/bank?filter=alle");
  await page.getByRole("button", { name: "Aktionen für Girokonto" }).click();
  await page.getByRole("menuitem", { name: "Umsatz eintragen …" }).click();
  const dialog = page.getByRole("dialog", { name: /Umsatz eintragen/ });
  await dialog.getByLabel("Buchungstag").fill(currentDay());
  await dialog.getByLabel("Betrag in €").fill("23,45");
  await dialog.getByLabel("Gegenpartei", { exact: true }).fill("Rätsel GmbH");
  await dialog.getByLabel("Verwendungszweck").fill("Kd 4711");
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog).toBeHidden();

  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel).toContainText("Rätsel GmbH");
  await direktBuchen(panel);
  await panel.getByLabel("Buchen als").selectOption("zuKlaeren");
  await expect(panel.getByText(/Durchlaufende Posten/)).toBeVisible();
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Aufheben" })).toBeVisible();

  await gehe(page, "/austausch");
  const zeile = page.getByRole("region", { name: "Zu klären" }).getByRole("article", { name: /^Rätsel GmbH vom/ });
  await expect(zeile).toContainText("23,45");
  await zeile.getByRole("button", { name: "Neu zuordnen" }).click();
  await page.waitForURL(/\/bank\?.*umsatz=/);
  await expect(panel).toContainText("Rätsel GmbH");
  await gehe(page, "/austausch");
  await expect(page.getByRole("article", { name: /^Rätsel GmbH vom/ })).toHaveCount(0);
});

test("Grund eines Stornos und Anmeldung im Änderungsprotokoll", async ({ page }) => {
  await gehe(page, "/kasse");
  const formular = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await formular.getByLabel("Betrag (€)").fill("12,00");
  await formular.getByRole("button", { name: "Eintragen" }).click();
  await page
    .getByRole("button", { name: /^Nr\. \d+ stornieren$/ })
    .first()
    .click();
  const rueckfrage = page.getByRole("dialog", { name: "Eintrag in der Kasse stornieren?" });
  await rueckfrage.getByRole("combobox", { name: "Grund (optional)" }).click();
  await page.getByRole("option", { name: "Anderer Grund" }).click();
  await rueckfrage.getByLabel("Welcher?").fill("Gehört in die Kasse der Filiale");
  await rueckfrage.getByRole("button", { name: "Stornieren" }).click();
  await expect(page.getByText("Gehört in die Kasse der Filiale")).toBeVisible();

  await gehe(page, "/einstellungen?bereich=betrieb");
  await page.getByRole("link", { name: "Protokoll ansehen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Änderungsprotokoll");
  await waehle(page, "Bereich", "Buchhaltung");
  const eintrag = page.getByRole("row", { name: /Grund eines Stornos angelegt/ }).first();
  await expect(eintrag).toContainText("Max Mustermann");
  await eintrag.getByRole("button", { name: /^Vergleich/ }).click();
  const vergleich = page.getByRole("dialog", { name: "Grund eines Stornos angelegt" });
  await expect(vergleich.getByRole("row", { name: /^Grund / })).toContainText("Gehört in die Kasse der Filiale");
  await vergleich.getByRole("button", { name: "Schließen" }).click();
  await expect(vergleich).toHaveCount(0);

  const csv = await page.request.get((await page.getByRole("link", { name: "Als CSV herunterladen" }).getAttribute("href"))!);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("Gehört in die Kasse der Filiale");

  await page.getByRole("link", { name: "Anmeldungen" }).click();
  await expect(page.getByRole("row", { name: /Max Mustermann/ }).first()).toBeVisible();
  const schalter = page.getByRole("checkbox", { name: /IP-Adresse jeder Anmeldung speichern/ });
  await schalter.check();
  await expect(page.getByRole("columnheader", { name: "IP-Adresse" })).toBeVisible();
  await schalter.uncheck();
  await expect(page.getByRole("columnheader", { name: "IP-Adresse" })).toHaveCount(0);
});
