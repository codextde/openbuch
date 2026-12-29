import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { bestaetigen, editorMenue, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Positionen mitten in der Liste einfügen, einzeln und aus einer Tabelle, und der Artikel hinter einer Position: öffnen,
 * ändern und die neue Fassung übernehmen. Entwurf und Artikel sind am Ende weg. Die Regeln prüfen
 * openbuch/positionen/{tabelle,artikelstand}.test.ts
 */

test.use({ storageState: SESSION });

test("Positionen einfügen und Änderungen am Artikel übernehmen", async ({ page }) => {
  await gehe(page, "/artikel");
  await page.getByRole("button", { name: "Neuer Artikel" }).first().click();
  const formular = page.getByRole("form", { name: "Neuer Artikel" });
  await formular.getByLabel("Bezeichnung", { exact: true }).fill("Klick Farbseite");
  await formular.getByLabel("Preis (€)").fill("0,0185");
  await formular.getByLabel("Interne Notiz (optional)").fill("Zählerstand vorher ablesen");
  await formular.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Artikel angelegt.")).toBeVisible();

  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await bezeichnungFeld(page, 1).fill("Einrichtung");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro").fill("95,00");

  // Strg+Enter in einem Feld: neue Position darunter, der Fokus steht in ihrer Bezeichnung
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(bezeichnungFeld(page, 2)).toBeFocused();
  await bezeichnungFeld(page, 2).fill("Abschluss");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro").fill("40,00");
  await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await page.getByRole("menuitem", { name: /^Position darunter einfügen/ }).click();
  await expect(bezeichnungFeld(page, 2)).toBeFocused();
  await expect(bezeichnungFeld(page, 3)).toHaveValue("Abschluss");

  // Zeilen aus einer Tabelle treten an die Stelle der leeren Position
  await bezeichnungFeld(page, 2).evaluate((feld) => {
    const daten = new DataTransfer();
    daten.setData("text/plain", "Bezeichnung\tMenge\tEinheit\tPreis\nKlick Farbseite\t12500\t\t\nAnfahrt\t1\tPsch.\t35,00");
    feld.dispatchEvent(new ClipboardEvent("paste", { clipboardData: daten, bubbles: true, cancelable: true }));
  });
  const dialog = page.getByRole("dialog", { name: "Mehrere Positionen einfügen" });
  await expect(dialog.getByRole("row")).toHaveCount(3);
  await dialog.getByRole("button", { name: "2 Positionen einfügen" }).click();
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Klick Farbseite");
  await expect(page.getByLabel("Einzelpreis netto Position 2 in Euro")).toHaveValue("0,0185");
  await expect(bezeichnungFeld(page, 3)).toHaveValue("Anfahrt");
  await expect(bezeichnungFeld(page, 4)).toHaveValue("Abschluss");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufHydrierung(page);

  // Artikel am Rand öffnen und teurer machen: Der Entwurf bleibt und fragt, was gelten soll
  await page.getByRole("button", { name: "Mehr zu Position 2" }).click();
  await page.getByRole("menuitem", { name: "Artikel öffnen" }).click();
  const rand = page.getByRole("dialog", { name: "Artikel bearbeiten" });
  await expect(rand.getByText("Zählerstand vorher ablesen")).toBeVisible();
  await rand.getByLabel("Preis (€)").fill("0,0199");
  await rand.getByRole("button", { name: "Speichern" }).click();
  await expect(rand).toHaveCount(0);
  const hinweis = page.getByRole("region", { name: /Ein Artikel hat sich geändert/ });
  await expect(hinweis).toContainText("0,0185 €");
  await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, new URL(page.url()).pathname);
  await hinweis.getByRole("button", { name: "Neue Werte übernehmen" }).click();
  await expect(hinweis).toHaveCount(0);
  await expect(page.getByLabel("Einzelpreis netto Position 2 in Euro")).toHaveValue("0,0199");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();

  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  await gehe(page, "/artikel");
  await page.getByRole("button", { name: "Weitere Aktionen zu Klick Farbseite" }).click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText("1 Artikel gelöscht.")).toBeVisible();
  await expect(page.getByText("Klick Farbseite")).toHaveCount(0);
});
