import { type Browser, expect, type Page } from "@playwright/test";
import { ANONYMOUS } from "./daten.ts";
import { bestaetigen } from "./einrichtung.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";

/* Ein weiterer Inhaber mit eigenem Konto (#3937): anmelden, einladen, anlegen und wieder entfernen */

export interface Person {
  name: string;
  email: string;
  password: string;
}

/** Füllt die Anmeldung mit Passwort aus und schickt sie ab, ob sie gelingt oder nicht; danach `angemeldet` */
export async function anmelden(page: Page, { email, password }: Omit<Person, "name">): Promise<void> {
  await gehe(page, "/login");
  await page.getByRole("button", { name: "Passwort verwenden" }).click();
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
}

/** Gleichzeitige Tests teilen sich die Adresse und damit die Bremse des Servers; dann nach der Wartezeit noch einmal */
export async function angemeldet(page: Page): Promise<void> {
  await expect(async () => {
    if (await page.getByText("Zu viele Versuche. Bitte warte etwas.").isVisible()) await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
    await page.waitForURL((adresse) => !adresse.pathname.startsWith("/login"), { timeout: 8_000 });
  }).toPass({ intervals: [11_000] });
}

/** Der frisch angemeldete `owner` lädt einen weiteren Inhaber ein; liefert dessen Einladungslink */
export async function inhaberEinladen(owner: Page, name: string): Promise<string> {
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await owner.getByRole("combobox", { name: "Rolle" }).click();
  await owner.getByRole("option", { name: "Inhaber" }).click();
  await expect(owner.getByRole("combobox", { name: "Rolle" })).toHaveAccessibleDescription(/Ein Inhaber hat dieselben Rechte wie du/);
  await owner.getByLabel("Bezeichnung").fill(name);
  await owner.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  // Die Rolle steht am Link, damit niemand versehentlich einen Zugang mit allen Rechten verschickt
  const link = owner.getByRole("textbox", { name: `Einladungslink für „${name}“ · Inhaber` });
  await expect(link).toHaveValue(/\/einladung\//);
  return link.inputValue();
}

/** Legt auf der geöffneten Einladung den Zugang an, ohne Passkey, und endet auf seiner Startseite */
export async function zugangAnlegen(page: Page, { name, email, password }: Person, start = "/"): Promise<void> {
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Zugang anlegen" }).click();
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL((adresse) => adresse.pathname === start);
}

/** Wählt im Menü eines Zugangs unter Einstellungen › Sicherheit einen Punkt */
export async function zugangAktion(owner: Page, name: string, punkt: string): Promise<void> {
  await owner.getByRole("button", { name: `Aktionen für ${name}` }).click();
  await owner.getByRole("menuitem", { name: punkt }).click();
}

export async function zugangEntfernen(owner: Page, name: string): Promise<void> {
  await zugangAktion(owner, name, "Entfernen");
  await bestaetigen(owner, "Entfernen");
  await expect(owner.getByRole("button", { name: `Aktionen für ${name}` })).toHaveCount(0);
}

export async function waehle(page: Page, feld: string, option: string): Promise<void> {
  await page.getByRole("combobox", { name: feld, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Lädt mit einer Vorlage ein und legt den Zugang in einem eigenen Browser an */
export async function zugangMitRechten(owner: Page, browser: Browser, { name, email, password }: Person, rolle: string, vorlage: string) {
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await waehle(owner, "Rolle", rolle);
  await waehle(owner, "Rechte", vorlage);
  await owner.getByLabel("Bezeichnung").fill(name);
  await sitzungAuffrischen();
  await owner.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = owner.getByRole("textbox", { name: new RegExp(`^Einladungslink für „${name}“`) });
  await expect(link).toHaveValue(/\/einladung\//);
  const context = await browser.newContext(ANONYMOUS);
  const page = await context.newPage();
  await gehe(page, await link.inputValue());
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  // Drei neue Konten in zehn Sekunden je Adresse, dann bremst der Server; gleichzeitige Tests teilen sich die Adresse
  const spaeter = page.getByRole("link", { name: "Später" });
  const gebremst = page.getByText("Zu viele Versuche. Bitte warte etwas.");
  await expect(async () => {
    await page.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(spaeter.or(gebremst)).toBeVisible();
    await expect(gebremst).toHaveCount(0, { timeout: 1 });
  }).toPass({ intervals: [11_000] });
  await spaeter.click();
  await page.waitForURL((adresse) => !adresse.pathname.startsWith("/einladung"));
  return { context, page };
}
