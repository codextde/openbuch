import { expect, test } from "@playwright/test";
import { ANONYMOUS, SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";
import { angemeldet, anmelden, zugangEntfernen, zugangMitRechten } from "./zugaenge.ts";

/* Mein Zugang: eine andere Sitzung beenden, überall abmelden; der Inhaber sieht die Anmeldungen der Person im Protokoll */

test.use({ storageState: SESSION });

const PERSON = { name: "Tina Sitzung", email: "sitzung@example.com", password: "ein-eigenes-e2e-passwort" };

test("Sitzungen ansehen und beenden", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  const { context, page } = await zugangMitRechten(owner, browser, PERSON, "Mitarbeiter", "Buchhaltung");
  const zweiter = await browser.newContext(ANONYMOUS);
  const handy = await zweiter.newPage();
  await anmelden(handy, PERSON);
  await angemeldet(handy);

  await gehe(page, "/zugang");
  await expect(page.getByRole("region", { name: "E-Mail-Adressen" })).toContainText(PERSON.email);
  const sitzungen = page.getByRole("region", { name: "Offene Sitzungen" });
  await expect(sitzungen.getByText("Diese Sitzung")).toBeVisible();
  await sitzungen.getByRole("button", { name: /^Sitzung .* beenden$/ }).click();
  await expect(sitzungen.getByText("Sitzung beendet.")).toBeVisible();
  await expect(sitzungen.getByRole("button", { name: /^Sitzung .* beenden$/ })).toHaveCount(0);
  await handy.goto("/zugang");
  await expect(handy).toHaveURL(/\/login/);

  await sitzungen.getByRole("button", { name: "Überall abmelden" }).click();
  await page.getByRole("dialog", { name: "Überall abmelden?" }).getByRole("button", { name: "Überall abmelden" }).click();
  await expect(page).toHaveURL(/\/login/);

  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await owner.getByRole("button", { name: `Aktionen für ${PERSON.name}` }).click();
  await owner.getByRole("menuitem", { name: "Anmeldungen ansehen" }).click();
  await owner.waitForURL(/ansicht=anmeldungen&person=/);
  await expect(owner.getByText("Passwort").first()).toBeVisible();

  await context.close();
  await zweiter.close();
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await zugangEntfernen(owner, PERSON.name);
});
