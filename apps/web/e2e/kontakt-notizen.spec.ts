import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { type Kontakt, kontaktAnlegen, ueberSchnellsuche } from "./einrichtung.ts";
import { fokusAuf, gehe } from "./warten.ts";

/*
 * Notizen am Kontakt (#2378, docs/kontakte-notizen.md) in der Zeitleiste: schreiben, über die Schnellsuche wiederfinden, ändern
 * und löschen. Ein eigener Kontakt, am Ende archiviert, weil die übrigen Tests von „mit-daten“ parallel mit den Kunden aus dem
 * Grundbestand rechnen.
 */

test.use({ storageState: SESSION });

const KUNDE: Kontakt = { name: "ZZZ Notizen Handel GmbH", street: "Bahnhofstraße 7", zip: "89073", city: "Ulm" };

test("Notiz schreiben, über die Schnellsuche finden, ändern und löschen", async ({ page }) => {
  await kontaktAnlegen(page, KUNDE);
  const verlauf = page.getByRole("region", { name: "Verlauf", exact: true });
  await expect(verlauf.getByText(/^Noch nichts da/)).toBeVisible();
  const feld = verlauf.getByRole("textbox", { name: "Neue Notiz" });

  // Leer: Meldung am Feld statt einer leeren Notiz
  await verlauf.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(verlauf.getByText("Neue Notiz fehlt.")).toBeVisible();
  await expect(feld).toBeFocused();

  await feld.fill("Rahmenvertrag bis Quittenernte\nRuft Montag zurück");
  // Während des Speicherns ist auch das Feld gesperrt, sonst ginge verloren, was man dabei weitertippt
  const weiter = Promise.withResolvers<void>();
  await page.route(/_serverFn/, async (route) => {
    if (route.request().method() === "POST") await weiter.promise;
    await route.fallback();
  });
  await verlauf.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(feld).toBeDisabled();
  weiter.resolve();
  await expect(verlauf.getByText("Notiz gespeichert.")).toBeFocused();
  await expect(feld).toHaveValue("");
  const zeile = verlauf.getByRole("listitem").filter({ hasText: "Rahmenvertrag" });
  await expect(zeile).toBeVisible();
  // Der Text einer Notiz steht nie in der Adresse
  expect(new URL(page.url()).search).toBe("");

  // Kontaktliste und Schnellsuche finden den Text; der Treffer nennt die Notiz als Fundstelle und zeigt die Notizen
  await gehe(page, "/kontakte");
  await page.getByRole("searchbox", { name: "Kontakte durchsuchen" }).fill("quittenernte");
  await expect(page.getByRole("region", { name: "Kontaktliste" }).getByRole("link", { name: /ZZZ Notizen Handel GmbH/ })).toBeVisible();
  await ueberSchnellsuche(page, "quittenernte", /ZZZ Notizen Handel GmbH/);
  await expect(zeile).toBeVisible();

  // Scheitert das Löschen, bleibt die Notiz stehen, und der Grund steht über der Zeitleiste
  const menue = zeile.getByRole("button", { name: /^Aktionen: Notiz/ });
  const loeschen = page.getByRole("dialog", { name: "Notiz löschen?" }).getByRole("button", { name: "Löschen" });
  await page.route(/_serverFn/, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await menue.click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await loeschen.click();
  await expect(verlauf.getByRole("alert")).toBeVisible();
  await expect(zeile).toBeVisible();
  await page.unroute(/_serverFn/);

  await menue.click();
  await page.getByRole("menuitem", { name: "Ändern" }).click();
  const dialog = page.getByRole("dialog", { name: "Notiz ändern" });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await fokusAuf(page, menue);
  await menue.click();
  await page.getByRole("menuitem", { name: "Ändern" }).click();
  await dialog.getByRole("textbox", { name: "Notiz" }).fill("Rahmenvertrag verlängert");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await expect(verlauf.getByText("Rahmenvertrag verlängert")).toBeVisible();
  // Der alte Fehler sähe sonst aus, als wäre das Ändern gescheitert
  await expect(verlauf.getByRole("alert")).toHaveCount(0);
  await expect(zeile.getByText("geändert", { exact: true })).toBeVisible();

  await menue.click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await loeschen.click();
  await expect(verlauf.getByText("Notiz gelöscht.")).toBeFocused();
  await expect(zeile).toHaveCount(0);

  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});
