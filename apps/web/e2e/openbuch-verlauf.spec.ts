import { expect, test } from "@playwright/test";
import { zipSync } from "fflate";
import { SESSION } from "./daten.ts";
import { type Kontakt, kontaktAnlegen } from "./einrichtung.ts";
import { gehe } from "./warten.ts";
import { waehle, zugangEntfernen, zugangMitRechten } from "./zugaenge.ts";

/*
 * Zeitleiste, Aufgaben, Kommentare und Unterlagen (docs/kontakte-verlauf.md, docs/aufgaben.md): am Kontakt eine Aufgabe
 * anlegen, taggen, kommentieren und abhaken, auf der Seite Aufgaben und der Übersicht wiederfinden, der Verlauf neben dem
 * Rechnungseditor, mehrere Dateien auf einmal, das Teilen aus einer anderen App und die Wahl der Benachrichtigungen. Eigene
 * Kontakte, am Ende archiviert.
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
  await neu.getByRole("combobox", { name: "Tags" }).fill("Zimmerei");
  await neu.getByRole("combobox", { name: "Tags" }).press("Enter");
  // Die Liste der Tags bleibt für weitere offen und liegt über den Feldern darunter
  await neu.getByRole("combobox", { name: "Tags" }).press("Tab");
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
  await verlauf.getByRole("button", { name: "Notieren" }).click();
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
  await gehe(page, "/aufgaben");
  await page.getByRole("button", { name: "Neue Aufgabe" }).click();
  const neu = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await neu.getByLabel("Aufgabe", { exact: true }).fill("ZZZ Drucker bestellen");
  await neu.getByLabel("Fällig am").fill("02.01.2020");
  await neu.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(neu).toBeHidden();
  // Die Karte steht nur da, solange etwas offen ist
  await gehe(page, "/");
  const haken = page.getByRole("region", { name: "Aufgaben", exact: true }).getByRole("checkbox", { name: "ZZZ Drucker bestellen erledigt" });
  await haken.click();
  await expect(haken).toBeHidden();
  await gehe(page, "/aufgaben?stand=erledigt");
  await expect(page.getByRole("checkbox", { name: "ZZZ Drucker bestellen erledigt" })).toBeChecked();
});

test("Mehrere Dateien am Kontakt ablegen und aus einer anderen App teilen", async ({ page }) => {
  const kunde: Kontakt = { name: "ZZZ Ablage GmbH", street: "Gerberau 5", zip: "79098", city: "Freiburg" };
  await kontaktAnlegen(page, kunde);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const pdf = (text: string) => ({ name: `${text}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 ${text}`) });
  const word = zipSync({ "[Content_Types].xml": new Uint8Array(1), "word/document.xml": new Uint8Array(1) });
  const verlauf = page.getByRole("region", { name: "Verlauf", exact: true });
  await verlauf
    .getByLabel("Unterlagen auswählen")
    .setInputFiles([
      pdf("Wartungsvertrag"),
      { name: "Angaben.docx", mimeType: "", buffer: Buffer.from(word) },
      { name: "a.exe", mimeType: "", buffer: Buffer.from("MZ") },
    ]);
  await expect(verlauf.getByRole("alert")).toContainText("2 Unterlagen abgelegt.");
  await expect(verlauf.getByRole("alert")).toContainText("a.exe: Als Unterlage sind PDF");
  await expect(verlauf.getByRole("listitem").filter({ hasText: "Wartungsvertrag" })).toBeVisible();

  // Word öffnet der Browser nie, auch nicht ohne „Herunterladen“
  const karte = page.getByRole("region", { name: "Unterlagen", exact: true });
  const antwort = await page.request.get(
    (await karte
      .getByRole("link", { name: /^Angaben/ })
      .first()
      .getAttribute("href"))!,
  );
  expect(antwort.headers()["content-disposition"]).toMatch(/^attachment/);
  expect(antwort.headers()["content-type"]).toBe("application/octet-stream");

  // Wie das Teilen-Menü: ein Formular an das Ziel aus dem Manifest
  await page.evaluate(() => {
    const form = Object.assign(document.createElement("form"), { method: "post", enctype: "multipart/form-data", action: "/api/teilen" });
    form.append(Object.assign(document.createElement("input"), { type: "file", name: "files", id: "geteilt" }));
    document.body.append(form);
  });
  await page.locator("#geteilt").setInputFiles(pdf("Lageplan"));
  await page.locator("#geteilt").evaluate((feld: HTMLInputElement) => feld.form!.submit());
  await expect(page.getByRole("heading", { name: "Geteilte Dateien" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Beleg ablegen" })).toBeVisible();
  await page.getByRole("combobox", { name: "Kontakt" }).fill("ZZZ Ablage");
  await page.getByRole("option", { name: /ZZZ Ablage GmbH/ }).click();
  await page.getByRole("button", { name: "Beim Kontakt ablegen" }).click();
  await expect(page).toHaveURL(new RegExp(`/kontakte/${id}`));
  await expect(page.getByRole("region", { name: "Unterlagen", exact: true }).getByRole("link", { name: /^Lageplan \(/ })).toBeVisible();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Benachrichtigungen: Beträge, Wege und Ruhezeit bleiben gespeichert", async ({ page }) => {
  await gehe(page, "/benachrichtigungen");
  const wahl = page.getByRole("region", { name: "Was du erfahren willst" });
  const speichern = wahl.getByRole("button", { name: "Speichern" });
  await wahl.getByLabel("Zahlungseingang ab").fill("viel");
  await speichern.click();
  await expect(wahl.getByText("Trag einen Betrag ab 0 € ein")).toBeVisible();
  await wahl.getByLabel("Zahlungseingang ab").fill("250");
  await wahl.getByLabel("Kontostand unter").fill("-100");
  await wahl.getByRole("group", { name: "Zahlungseingang", exact: true }).getByRole("checkbox", { name: "E-Mail" }).check();
  await wahl.getByRole("checkbox", { name: /^Ruhezeit/ }).check();
  await speichern.click();
  await expect(wahl.getByText("Gespeichert.")).toBeVisible();

  await gehe(page, "/benachrichtigungen");
  await expect(wahl.getByLabel("Zahlungseingang ab")).toHaveValue("250,00");
  await expect(wahl.getByLabel("Kontostand unter")).toHaveValue("-100,00");
  await expect(wahl.getByRole("group", { name: "Zahlungseingang", exact: true }).getByRole("checkbox", { name: "E-Mail" })).toBeChecked();
  await wahl.getByRole("group", { name: "Zahlungseingang", exact: true }).getByRole("checkbox", { name: "E-Mail" }).uncheck();
  await wahl.getByRole("checkbox", { name: /^Ruhezeit/ }).uncheck();
  await wahl.getByLabel("Kontostand unter").fill("");
  await speichern.click();
  await expect(wahl.getByText("Gespeichert.")).toBeVisible();
});

test("Eine Aufgabe für eine Mitarbeiterin: Glocke, abhaken, der Kontakt bleibt verborgen", async ({ page: owner, browser }) => {
  test.setTimeout(180_000);
  const nora = { name: "Nora Lohnfach", email: "nora.lohnfach@example.com", password: "mitarbeiter-passwort-e2e" };
  const { context, page } = await zugangMitRechten(owner, browser, nora, "Mitarbeiter", "Lohn");
  const kunde: Kontakt = { ...KUNDE, name: "ZZZ Verborgen GmbH" };
  await kontaktAnlegen(owner, kunde);
  const verlauf = owner.getByRole("region", { name: "Verlauf", exact: true });
  await verlauf.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const neu = owner.getByRole("dialog", { name: "Neue Aufgabe" });
  await neu.getByLabel("Aufgabe", { exact: true }).fill("Zuschlag für Samstag klären");
  await waehle(owner, "Zuständig", nora.name);
  await neu.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(neu).toBeHidden();

  await page.reload();
  await page.getByRole("link", { name: "Benachrichtigungen, 1 ungelesen" }).click();
  // Ohne das Recht „Bank“ gibt es zu den Konten nichts zu wählen
  await expect(page.getByRole("group", { name: "Zusammenarbeit" })).toBeVisible();
  await expect(page.getByLabel("Zahlungseingang ab")).toHaveCount(0);
  await page.getByRole("link", { name: /Zuschlag für Samstag klären/ }).click();
  const dialog = page.getByRole("dialog", { name: "Aufgabe ändern" });
  await expect(dialog.getByLabel("Aufgabe", { exact: true })).toHaveValue("Zuschlag für Samstag klären");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByText(kunde.name)).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Zuschlag für Samstag klären erledigt" }).click();
  await expect(page.getByText("Nichts offen.")).toBeVisible();
  await context.close();

  await owner.reload();
  await expect(verlauf.getByRole("link", { name: "Aufgabe erledigt: Zuschlag für Samstag klären" })).toBeVisible();
  await owner.getByRole("button", { name: "Archivieren" }).click();
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await zugangEntfernen(owner, nora.name);
});
