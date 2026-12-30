import { type Browser, expect, type Page, test } from "@playwright/test";
import { CUSTOMERS, durchlaufSeite, einrichten, kontaktAnlegen, kontrasteInThemes, ohneAxeVerstoesse } from "./einrichtung.ts";
import { YEAR } from "./daten.ts";
import { gehe, warteAufSeite } from "./warten.ts";
import { angemeldet, anmelden, waehle } from "./zugaenge.ts";

/*
 * Mehrere Firmen in einer Installation (Durchlauf „mehrere-firmen“, docs/mehrere-firmen.md): Aus der einen Firma heraus eine zweite
 * anlegen, ohne die Sitzung zu verlieren, wechseln, in beiden arbeiten, eine Person nur in die zweite einladen, archivieren.
 * Trennung von Datenbank, Dateien, Merkern und Hintergrundläufen prüfen die Tests in src/server/firmen und modules/firmen.
 */

test.describe.configure({ mode: "serial" });

const ERSTE = "Mustermann IT · Max Mustermann";
const ZWEITE = "Muster Werkstatt UG";
const PFAD = "/f/muster-werkstatt";
const MITARBEITERIN = { name: "Büro Beispiel", email: "buero@example.com", password: "buero-passwort-e2e" };
const [NUR_ERSTE, NUR_ZWEITE] = CUSTOMERS as [(typeof CUSTOMERS)[number], (typeof CUSTOMERS)[number]];

let page: Page;
let pageErrors: string[] = [];
/** Anfang der Adressen der ersten Firma, steht erst mit der zweiten fest */
let pfadErste = "";

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => page?.context().close());

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const umschalter = (seite = page) => seite.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("button", { name: "Firma wechseln" });

async function wechseln(name: string): Promise<void> {
  await umschalter().click();
  await page.getByRole("group", { name: "Firma wechseln" }).getByRole("link", { name }).click();
  await expect(umschalter()).toHaveAccessibleName(new RegExp(name));
  await warteAufSeite(page);
}

async function kontakteSind(da: string, fehlt: string): Promise<void> {
  await expect(page.getByRole("link", { name: da })).toBeVisible();
  await expect(page.getByText(fehlt)).toHaveCount(0);
}

test("mit einer Firma ist nichts davon zu sehen, die Adressen haben keinen Anfang", async () => {
  await einrichten(page);
  await kontaktAnlegen(page, NUR_ERSTE);
  expect(new URL(page.url()).pathname).toMatch(/^\/kontakte\//);
  await expect(umschalter()).toHaveCount(0);
});

test("zweite Firma anlegen: Die Anmeldung bleibt, die Übersicht zeigt beide", async () => {
  test.setTimeout(400_000);
  await ohneAxeVerstoesse(page, ["/firmen/neu"]);
  await gehe(page, "/einstellungen");
  await page.getByRole("link", { name: "Neue Firma" }).click();
  await page.getByLabel("Name der Firma").fill(ZWEITE);
  await page.getByLabel("Rechtsform").selectOption("ug");
  await page.getByLabel("Kontenrahmen").selectOption("SKR04");
  await page.getByLabel("Vorlage").selectOption({ index: 1 });
  await expect(page.getByLabel("Kürzel in der Adresse")).toHaveValue("muster-werkstatt");
  await page.getByRole("button", { name: "Firma anlegen" }).click();
  await expect(page.getByRole("link", { name: `${ZWEITE} öffnen` })).toBeVisible({ timeout: 300_000 });
  expect(new URL(page.url()).pathname).toBe("/firmen");
  const erste = page.getByRole("link", { name: `${ERSTE} öffnen` });
  pfadErste = (await erste.getAttribute("href"))!.replace(/\/$/, "");
  expect(pfadErste).toMatch(/^\/f\/[a-z0-9-]+$/);
  await ohneAxeVerstoesse(page, ["/firmen"]);
  await kontrasteInThemes(page, ["/firmen"]);
});

test("jede Firma hat ihre Kontakte, ein Klick wechselt", async () => {
  await gehe(page, "/firmen");
  await page.getByRole("link", { name: `${ZWEITE} öffnen` }).click();
  await expect(umschalter()).toHaveAccessibleName(new RegExp(ZWEITE));
  await gehe(page, `${PFAD}/kontakte/neu`);
  await page.getByLabel("Name oder Firma").fill(NUR_ZWEITE.name);
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  expect(new URL(page.url()).pathname).toMatch(new RegExp(`^${PFAD}/kontakte/`));
  await gehe(page, `${PFAD}/kontakte`);
  await kontakteSind(NUR_ZWEITE.name, NUR_ERSTE.name);
  await wechseln(ERSTE);
  expect(new URL(page.url()).pathname).toBe(`${pfadErste}/`);
  await gehe(page, `${pfadErste}/kontakte`);
  await kontakteSind(NUR_ERSTE.name, NUR_ZWEITE.name);
  // Alte Lesezeichen ohne Anfang führen in die zuletzt geöffnete Firma
  await gehe(page, "/kontakte");
  expect(new URL(page.url()).pathname).toBe(`${pfadErste}/kontakte`);
});

async function einladen(): Promise<string> {
  await gehe(page, `${PFAD}/einstellungen?bereich=sicherheit`);
  await waehle(page, "Rolle", "Mitarbeiter");
  await waehle(page, "Rechte", "Büro");
  await page.getByLabel("Bezeichnung").fill(MITARBEITERIN.name);
  await page.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = page.getByRole("textbox", { name: new RegExp(`Einladungslink für „${MITARBEITERIN.name}“`) });
  await expect(link).toHaveValue(/\/einladung\//);
  return link.inputValue();
}

async function neuerBrowser(browser: Browser): Promise<Page> {
  const kontext = await browser.newContext();
  return kontext.newPage();
}

test("wer nur in die zweite eingeladen ist, kommt in keine andere und merkt nichts davon", async ({ browser }) => {
  const link = await einladen();
  const seite = await neuerBrowser(browser);
  await gehe(seite, link);
  await seite.getByLabel("Name").fill(MITARBEITERIN.name);
  await seite.getByLabel("E-Mail").fill(MITARBEITERIN.email);
  await seite.getByLabel("Passwort").fill(MITARBEITERIN.password);
  await seite.getByRole("button", { name: "Zugang anlegen" }).click();
  await seite.getByRole("link", { name: "Später" }).click();
  await seite.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`));
  await expect(umschalter(seite)).toHaveCount(0);

  // Die Adresse der ersten Firma öffnet sich nicht, und keine Schnittstelle antwortet mit ihren Daten
  await seite.goto(`${pfadErste}/kontakte`);
  await expect(seite.getByText(NUR_ERSTE.name)).toHaveCount(0);
  await expect(seite.getByText(ERSTE)).toHaveCount(0);
  for (const adresse of ["/api/belege-zip", `/api/export/${YEAR}`, "/api/logo"]) {
    const antwort = await seite.request.get(pfadErste + adresse, { maxRedirects: 0 });
    expect(antwort.status(), adresse).toBe(401);
  }
  await seite.context().close();

  const wieder = await neuerBrowser(browser);
  await anmelden(wieder, MITARBEITERIN);
  await angemeldet(wieder);
  await wieder.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`));
  await wieder.context().close();
});

test("archivieren schließt eine Firma, zurückholen öffnet sie wieder", async () => {
  await gehe(page, "/firmen");
  await page.getByText("Firmen verwalten").click();
  await page.getByRole("button", { name: `${ZWEITE} archivieren` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("link", { name: `${ZWEITE} öffnen` })).toHaveCount(0);
  await page.goto(`${PFAD}/kontakte`);
  await expect(page.getByText(NUR_ZWEITE.name)).toHaveCount(0);
  await gehe(page, "/firmen");
  await page.getByText("Firmen verwalten").click();
  await page.getByRole("button", { name: `${ZWEITE} zurückholen` }).click();
  await page.getByRole("link", { name: `${ZWEITE} öffnen` }).click();
  await gehe(page, `${PFAD}/kontakte`);
  await kontakteSind(NUR_ZWEITE.name, NUR_ERSTE.name);
});
