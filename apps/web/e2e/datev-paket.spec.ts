import { readFile } from "node:fs/promises";
import { type Download, expect, type Locator, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";

/*
 * DATEV-Stapel mit Belegbildern und eigenen Konten der Kanzlei (Einstellungen › Export), mit den Daten aus dem Grundbestand.
 * Inhalt und Aufbau der Dateien prüfen die Tests neben modules/archiv/datev-belegpaket.ts und packages/import.
 */

test.use({ storageState: SESSION });

async function lade(knopf: Locator): Promise<{ download: Download; bytes: Uint8Array }> {
  const [download] = await Promise.all([knopf.page().waitForEvent("download"), knopf.click()]);
  return { download, bytes: new Uint8Array(await readFile((await download.path())!)) };
}

test("lädt Stapel und Belegbilder mit denselben Kennungen, das Konto der Kanzlei steht nur im Stapel", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=export");
  const anpassen = page.getByRole("region", { name: "Stapel an die Kanzlei anpassen" });
  await anpassen.getByRole("combobox", { name: "Konto in OpenBuch" }).fill("1200");
  await anpassen.getByLabel("Konto bei der Steuerberatung").fill("8400");
  await anpassen.getByRole("button", { name: "Zuordnen" }).click();
  await expect(anpassen.getByText(/^8400 ist in DATEV ein Automatikkonto/)).toBeVisible();
  await anpassen.getByLabel("Konto bei der Steuerberatung").fill("1290");
  await anpassen.getByRole("button", { name: "Zuordnen" }).click();
  await expect(anpassen.getByRole("cell", { name: "1290" })).toBeVisible();

  const karte = page.getByRole("form", { name: "DATEV-Export" });
  await karte.getByLabel("Beraternummer").fill("29098");
  await karte.getByLabel("Mandantennummer").fill("55003");
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByText("Gespeichert.")).toBeVisible();
  await karte.getByRole("checkbox", { name: "Mit Belegbildern" }).check();
  const paket = await lade(karte.getByRole("link", { name: /^Belege herunterladen \(ZIP/ }));
  expect(paket.download.suggestedFilename()).toMatch(/^Belege_\d{4}\.zip$/);
  const dateien = unzipSync(paket.bytes);
  const guids = [...strFromU8(dateien["document.xml"]!).matchAll(/<document guid="([0-9A-F-]{36})"/g)].map((m) => m[1]);
  expect(guids.length).toBeGreaterThan(0);

  const stapel = await lade(karte.getByRole("link", { name: "Buchungsstapel herunterladen" }));
  const text = new TextDecoder("windows-1252").decode(stapel.bytes);
  for (const guid of guids) expect(text).toContain(`"BEDI ""${guid}"""`);
  expect(text).toContain(";1290;");
  expect(text).not.toContain(";1200;");
  await expect(karte.getByText(/^Buchungsstapel zuletzt exportiert am/)).toBeVisible();

  await anpassen.getByRole("button", { name: "Zuordnung für 1200 entfernen" }).click();
  await expect(anpassen.getByRole("cell", { name: "1290" })).toHaveCount(0);
});

test("stellt Belege ohne Stapel für eine Kanzlei zusammen, die selbst bucht", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=export");
  const karte = page.getByRole("region", { name: "Nur Belege für DATEV" });
  await karte.getByRole("button", { name: "Belege zusammenstellen" }).click();
  const { bytes } = await lade(karte.getByRole("link", { name: /^Belege herunterladen \(ZIP/ }));
  const namen = Object.keys(unzipSync(bytes));
  expect(namen).toContain("document.xml");
  expect(namen.some((name) => name.endsWith("_Daten.xml"))).toBe(true);
});
