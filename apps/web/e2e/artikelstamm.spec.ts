import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { artikelInPosition, bestaetigen, editorMenue, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Artikelstamm: Nummer mit Vorschlag, GTIN, Einkaufspreis mit Marge, kopieren, filtern, als CSV laden, mehrere auf einmal löschen.
 * Ein Artikel auf einem Entwurf bleibt dabei stehen. Am Ende ist alles wieder weg. Regeln: server/modules/stammdaten/artikel-liste.test.ts
 */

test.use({ storageState: SESSION });

test("Artikel mit GTIN und Einkaufspreis anlegen, kopieren, laden und löschen", async ({ page }) => {
  await gehe(page, "/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const formular = page.getByRole("form", { name: "Neuer Artikel" });
  await formular.getByRole("button", { name: "Produkt", exact: true }).click();
  await expect(formular.getByLabel("Einheit")).toHaveValue("Stk.");
  await formular.getByLabel("Bezeichnung", { exact: true }).fill("Stammprobe Kabel");
  await formular.getByLabel("Artikelnummer (optional)").fill("STP-009");
  await formular.getByLabel("GTIN / EAN (optional)").fill("4006381333932");
  await formular.getByLabel("Preis (€)").fill("12,00");
  await formular.getByLabel("Einkaufspreis netto (€, optional)").fill("7,50");
  await expect(formular.getByText("Marge 37,5 %: 4,50 € je Stk., netto.")).toBeVisible();
  await formular.getByRole("button", { name: "Anlegen" }).click();
  await expect(formular.getByText("Die Prüfziffer der GTIN stimmt nicht")).toBeVisible();
  await formular.getByLabel("GTIN / EAN (optional)").fill("4 006381 333931");
  await formular.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Artikel angelegt.")).toBeVisible();

  // Die Kopie beginnt ohne Nummer und GTIN; eine vergebene Nummer weist der Server ab
  await page.getByRole("button", { name: "Weitere Aktionen zu Stammprobe Kabel" }).click();
  await page.getByRole("menuitem", { name: "Kopieren" }).click();
  await expect(formular.getByLabel("Bezeichnung", { exact: true })).toHaveValue("Stammprobe Kabel");
  await expect(formular.getByLabel("GTIN / EAN (optional)")).toHaveValue("");
  await expect(formular.getByLabel("Einkaufspreis netto (€, optional)")).toHaveValue("7,50");
  await formular.getByLabel("Bezeichnung", { exact: true }).fill("Stammprobe Stecker");
  await formular.getByLabel("Artikelnummer (optional)").fill("stp-009");
  await formular.getByRole("button", { name: "Anlegen" }).click();
  await expect(formular.getByRole("alert")).toContainText("steht schon im Artikel „Stammprobe Kabel“");
  await formular.getByLabel("Artikelnummer (optional)").fill("");
  await expect(formular.getByRole("button", { name: /^Nächste Nummer .+ nehmen$/ })).toBeVisible();
  await formular.getByLabel("Artikelnummer (optional)").fill("STP-010");
  await formular.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Artikel angelegt.")).toBeVisible();
  await ohneAxeVerstoesse(page, ["/artikel"]);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Filter und Export zeigen dieselben Artikel
  await gehe(page, "/artikel?suche=Stammprobe&art=produkt");
  const liste = page.getByRole("region", { name: "Artikelliste" });
  await expect(liste.getByText("STP-009")).toBeVisible();
  await page.getByRole("button", { name: "Ansicht" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Spalte Marge" }).click();
  await expect(liste.getByText("37,5 %")).toHaveCount(2);
  await page.getByRole("button", { name: "Aktionen für Artikel" }).click();
  const laden = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /CSV exportieren \(2\)/ }).click();
  const csv = readFileSync(await (await laden).path(), "utf8");
  expect(csv.split("\r\n")[1]).toBe("STP-009;4006381333931;Produkt;Stammprobe Kabel;;;;Stk.;12,00;;19,00;7,50;");

  // Einer steht auf einem Entwurf und bleibt beim Löschen
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelInPosition(page, 1, "Stammprobe Kabel");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  const entwurf = new URL(page.url()).pathname;
  await gehe(page, "/artikel?suche=Stammprobe");
  await page.getByRole("checkbox", { name: "Alle gezeigten auswählen" }).check();
  const auswahl = page.getByRole("region", { name: "Ausgewählte Artikel" });
  await expect(auswahl).toContainText("2 Artikel ausgewählt");
  await auswahl.getByRole("button", { name: "Löschen" }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText("1 Artikel gelöscht. 1 Artikel steht auf Belegen oder in Vorlagen und bleibt.")).toBeVisible();
  await expect(liste.getByText("Stammprobe Stecker")).toHaveCount(0);

  await gehe(page, entwurf);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  await gehe(page, "/artikel?suche=Stammprobe");
  await page.getByRole("button", { name: "Weitere Aktionen zu Stammprobe Kabel" }).click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText("1 Artikel gelöscht.")).toBeVisible();
});
