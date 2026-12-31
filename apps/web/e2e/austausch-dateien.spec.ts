import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";
import { zugangAktion, zugangEntfernen, zugangMitRechten } from "./zugaenge.ts";

/*
 * Dateiaustausch: Die Steuerberatung legt einen Bescheid ab, der Inhaber findet ihn auf der Übersicht, öffnet und löscht ihn.
 * Ein Beleg, der dabei war, geht zu den Belegen. Das Jahresarchiv legt der Inhaber direkt aus dem Export in den Austausch.
 */

test.use({ storageState: SESSION });

const KANZLEI = { name: "Kanzlei Dateien", email: "dateien@example.com", password: "kanzlei-passwort-e2e" };
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name} ${crypto.randomUUID()}\n%%EOF`) });

test("Dateien ablegen, öffnen, zu den Belegen verschieben und löschen", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  const { context, page } = await zugangMitRechten(owner, browser, KANZLEI, "Steuerberatung", "Liest nur");

  await gehe(page, "/austausch");
  await page.getByLabel("Dateien auswählen").setInputFiles([pdf("Bescheid 2025.pdf"), pdf("Tankbeleg.pdf"), { ...pdf("setup.exe"), mimeType: "" }]);
  const dialog = page.getByRole("dialog", { name: "Dateien hochladen" });
  await dialog.getByLabel("Ordner (optional)").fill("Bescheide");
  await dialog.getByLabel("Notiz (optional)").fill("Einspruch bis Ende Januar");
  await dialog.getByRole("button", { name: "Hochladen" }).click();
  const dateien = page.getByRole("region", { name: "Dateien" });
  await expect(dateien.getByText("2 Dateien hochgeladen. setup.exe: Diese Art von Datei geht nicht.", { exact: false })).toBeVisible();
  await expect(dateien.getByRole("heading", { name: "Bescheide" })).toBeVisible();
  await expect(dateien.getByText("noch nicht geöffnet")).toHaveCount(2);

  await gehe(owner, "/");
  // Dringendere Aufgaben können die Dateien hinter „n weitere“ schieben (TrimmedList)
  const weitere = owner.getByRole("region", { name: "Zu erledigen" }).getByRole("button", { name: /^\d+ weitere$/ });
  if ((await weitere.count()) > 0) await weitere.click();
  await expect(owner.getByText("2 neue Dateien der Steuerberatung")).toBeVisible();
  await gehe(owner, "/austausch");
  const beimInhaber = owner.getByRole("region", { name: "Dateien" });
  await expect(beimInhaber.getByText("Neu", { exact: true })).toHaveCount(2);
  await expect(beimInhaber.getByText("Einspruch bis Ende Januar").first()).toBeVisible();
  const laden = owner.waitForEvent("download");
  await zugangAktion(owner, "Bescheid 2025.pdf", "Herunterladen");
  expect((await laden).suggestedFilename()).toBe("Bescheid 2025.pdf");
  await zugangAktion(owner, "Tankbeleg.pdf", "Zu den Belegen verschieben");
  await owner.waitForURL(/\/belege\/[0-9a-f-]{36}$/);
  await expect(owner.getByText("Tankbeleg.pdf").first()).toBeVisible();

  await gehe(owner, "/einstellungen?bereich=export");
  const archiv = owner.getByRole("region", { name: "Jahresarchiv" });
  await archiv.getByRole("button", { name: "In den Austausch legen" }).click();
  await expect(archiv.getByRole("link", { name: "Liegt im Austausch" })).toBeVisible({ timeout: 60_000 });

  await gehe(page, "/steuerberatung");
  await page.getByRole("link", { name: "1 neue Datei vom Mandanten" }).click();
  await expect(dateien.getByText(/· geöffnet am/)).toBeVisible();
  // Fremde Dateien ändert und löscht die Steuerberatung nicht
  await dateien.getByRole("button", { name: /^Aktionen für .*\.zip$/ }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Herunterladen"]);
  await page.keyboard.press("Escape");

  await gehe(owner, "/austausch");
  await zugangAktion(owner, "Bescheid 2025.pdf", "Löschen");
  await owner.getByRole("dialog", { name: "„Bescheid 2025.pdf“ löschen?" }).getByRole("button", { name: "Löschen" }).click();
  await expect(beimInhaber.getByText("„Bescheid 2025.pdf“ gelöscht.")).toBeVisible();

  await context.close();
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await zugangEntfernen(owner, KANZLEI.name);
});
