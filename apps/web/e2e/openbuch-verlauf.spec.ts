import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { type Kontakt, kontaktAnlegen } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Zeitleiste, Aufgaben und Kommentare (docs/kontakte-verlauf.md, docs/aufgaben.md): am Kontakt eine Aufgabe anlegen, taggen,
 * kommentieren und abhaken, auf der Seite Aufgaben und der Übersicht wiederfinden, und der Verlauf neben dem Angebotseditor. Ein
 * eigener Kontakt, am Ende archiviert.
 */

test.use({ storageState: SESSION });

const KUNDE: Kontakt = { name: "ZZZ Verlauf Bau GmbH", street: "Gerberau 3", zip: "79098", city: "Freiburg" };

test("Aufgabe am Kontakt anlegen, kommentieren, taggen, abhaken und filtern", async ({ page }) => {
  await kontaktAnlegen(page, KUNDE);
  const verlauf = page.getByRole("region", { name: "Verlauf", exact: true });
  await verlauf.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const neu = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await neu.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(neu.getByText("Aufgabe fehlt.")).toBeVisible();
  await neu.getByLabel("Aufgabe", { exact: true }).fill("Aufmaß Dachgeschoss");
  await neu.getByLabel("Fällig am").fill("01.02.2030");
  await neu.getByLabel("Tags").fill("Zimmerei");
  await neu.getByLabel("Tags").press("Enter");
  // Die Liste der Tags bleibt für weitere offen und liegt über den Feldern darunter
  await neu.getByLabel("Tags").press("Tab");
  await neu.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(neu).toBeHidden();
  const aufgabe = verlauf.getByRole("listitem").filter({ hasText: "Aufmaß Dachgeschoss" });
  await expect(aufgabe).toContainText("Fällig am 01.02.2030");
  await expect(aufgabe).toContainText("Zimmerei");

  await aufgabe.getByRole("button", { name: "Aktionen zu Aufmaß Dachgeschoss" }).click();
  await page.getByRole("menuitem", { name: "Kommentieren" }).click();
  const kommentare = page.getByRole("dialog", { name: /^Kommentare: Aufmaß/ });
  await kommentare.getByLabel("Neuer Kommentar").fill("Leiter mitnehmen");
  await kommentare.getByRole("button", { name: "Kommentieren" }).click();
  await expect(kommentare.getByText("Leiter mitnehmen")).toBeVisible();
  await kommentare.getByRole("button", { name: "Schließen" }).click();
  await expect(verlauf.getByRole("link", { name: /^Kommentar zu Aufgabe/ })).toBeVisible();

  // Dieselbe Aufgabe auf ihrer Seite, gesucht und abgehakt
  await gehe(page, "/aufgaben");
  await page.getByRole("searchbox", { name: "Aufgaben durchsuchen" }).fill("dachgeschoss");
  const offene = page.getByRole("region", { name: "Offene Aufgaben" });
  await expect(offene.getByRole("heading", { name: "Später" })).toBeVisible();
  await offene.getByRole("checkbox", { name: "Aufmaß Dachgeschoss erledigt" }).click();
  await expect(offene.getByText("Keine Aufgabe passt zu diesem Filter.")).toBeVisible();
  await page.getByRole("button", { name: "Erledigt", exact: true }).click();
  await expect(page.getByRole("region", { name: "Erledigte Aufgaben" }).getByText("Aufmaß Dachgeschoss")).toBeVisible();

  // Erledigt steht sie in der Zeitleiste; die Gruppen und Tags filtern
  await page.getByRole("link", { name: KUNDE.name }).first().click();
  await expect(verlauf.getByRole("link", { name: "Aufgabe erledigt: Aufmaß Dachgeschoss" })).toBeVisible();
  await verlauf.getByRole("textbox", { name: "Neue Notiz" }).fill("Schlüssel beim Nachbarn");
  await verlauf.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(verlauf.getByText("Notiz gespeichert.")).toBeVisible();
  await verlauf.getByRole("button", { name: /^Notizen/ }).click();
  await expect(verlauf.getByRole("link", { name: "Aufgabe erledigt: Aufmaß Dachgeschoss" })).toBeHidden();
  await expect(verlauf.getByText("Schlüssel beim Nachbarn")).toBeVisible();
  await verlauf.getByRole("button", { name: "Alles", exact: true }).click();
  await expect(verlauf.getByRole("link", { name: "Aufgabe erledigt: Aufmaß Dachgeschoss" })).toBeVisible();

  // Neben dem Editor, noch vor dem ersten Speichern
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  await gehe(page, `/rechnungen/neu?kunde=${id}`);
  await page.getByRole("button", { name: "Weitere Aktionen" }).first().click();
  await page.getByRole("menuitem", { name: "Verlauf des Kunden" }).click();
  const blatt = page.getByRole("complementary", { name: KUNDE.name });
  await expect(blatt.getByText("Schlüssel beim Nachbarn")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(blatt).toBeHidden();

  await gehe(page, `/kontakte/${id}`);
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Karte Aufgaben auf der Übersicht: anlegen und abhaken", async ({ page }) => {
  await gehe(page, "/");
  const karte = page.getByRole("region", { name: "Aufgaben", exact: true });
  await karte.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const neu = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await neu.getByLabel("Aufgabe", { exact: true }).fill("ZZZ Drucker bestellen");
  await neu.getByLabel("Fällig am").fill("02.01.2020");
  await neu.getByRole("button", { name: "Aufgabe anlegen" }).click();
  const haken = karte.getByRole("checkbox", { name: "ZZZ Drucker bestellen erledigt" });
  await expect(haken).toBeVisible();
  await haken.click();
  await expect(haken).toBeHidden();
  await karte.getByRole("button", { name: "Erledigt", exact: true }).click();
  await expect(karte.getByRole("checkbox", { name: "ZZZ Drucker bestellen erledigt" })).toBeChecked();
});
