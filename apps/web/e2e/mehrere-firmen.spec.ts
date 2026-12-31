import { type Browser, expect, type Page, test } from "@playwright/test";
import { CUSTOMERS, durchlaufSeite, einrichten, kontaktAnlegen, kontrasteInThemes, ohneAxeVerstoesse } from "./einrichtung.ts";
import { receiptJpeg } from "./belegbild.ts";
import { YEAR } from "./daten.ts";
import { netzSchalter } from "./netz.ts";
import { gehe, warteAufSeite } from "./warten.ts";
import { PASSWORT_LINK_UNGUELTIG } from "../src/lib/passwort.ts";
import { TEILEN_OHNE_FIRMA } from "../src/openbuch/firmen/pfad.ts";
import { angemeldet, anmelden, waehle, zugangAktion } from "./zugaenge.ts";

/*
 * Mehrere Firmen in einer Installation (Durchlauf „mehrere-firmen“, docs/mehrere-firmen.md): Aus der einen Firma heraus eine zweite
 * anlegen, ohne die Sitzung zu verlieren, wechseln, in beiden arbeiten, eine Person nur in die zweite einladen, archivieren.
 * Trennung von Datenbank, Dateien, Merkern und Hintergrundläufen prüfen die Tests in src/server/firmen und modules/firmen.
 */

test.describe.configure({ mode: "serial" });

const ERSTE = "Mustermann IT · Max Mustermann";
const ZWEITE = "Muster Werkstatt UG";
const PFAD = "/f/muster-werkstatt";
const NEUES_PASSWORT = "winter-kiesel-boot-tasse";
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
  // Zwei Datenbanken mit allen Migrationen; auf einer ausgelasteten Maschine mehrere Minuten
  test.setTimeout(700_000);
  await ohneAxeVerstoesse(page, ["/firmen/neu"]);
  await gehe(page, "/einstellungen");
  await page.getByRole("link", { name: "Neue Firma" }).click();
  await page.getByLabel("Name der Firma").fill(ZWEITE);
  await page.getByLabel("Rechtsform").selectOption("ug");
  await page.getByLabel("Kontenrahmen").selectOption("SKR04");
  await page.getByLabel("Vorlage").selectOption({ index: 1 });
  await expect(page.getByLabel("Kürzel in der Adresse")).toHaveValue("muster-werkstatt");
  await page.getByRole("button", { name: "Firma anlegen" }).click();
  await expect(page.getByRole("link", { name: `${ZWEITE} öffnen` })).toBeVisible({ timeout: 600_000 });
  expect(new URL(page.url()).pathname).toBe("/firmen");
  const erste = page.getByRole("link", { name: `${ERSTE} öffnen` });
  pfadErste = (await erste.getAttribute("href"))!.replace(/\/$/, "");
  expect(pfadErste).toMatch(/^\/f\/[a-z0-9-]+$/);
  // Der Durchlauf hat keinen Systemversand: „Passwort vergessen?“ erreicht ab jetzt nicht mehr jeden
  await expect(page.getByRole("link", { name: "Systemversand einrichten" })).toHaveAttribute("href", "/hilfe/installation-konfiguration.html#systemversand");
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
  // Die eingebaute Hilfe ist für alle dieselbe; sie kennt die Seite auch mit der Firma davor und führt in dieselbe zurück
  const hilfe = page.getByRole("link", { name: "Hilfe zu dieser Seite" });
  await expect(hilfe).toHaveAttribute("href", `${PFAD}/hilfe/kontakte.html`);
  const neuerTab = page.context().waitForEvent("page");
  await hilfe.click();
  const hilfeseite = await neuerTab;
  await expect(hilfeseite.getByRole("heading", { level: 1 })).toBeVisible();
  await hilfeseite.getByRole("link", { name: "Zu OpenBuch" }).first().click();
  await hilfeseite.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`) && !adresse.pathname.includes("hilfe"));
  await hilfeseite.close();
  expect((await page.request.get("/hilfe/kontakte.html")).status()).toBe(200);
  await wechseln(ERSTE);
  expect(new URL(page.url()).pathname).toBe(`${pfadErste}/`);
  await gehe(page, `${pfadErste}/kontakte`);
  await kontakteSind(NUR_ERSTE.name, NUR_ZWEITE.name);
  // Alte Lesezeichen ohne Anfang führen in die erste Firma
  await gehe(page, "/kontakte");
  expect(new URL(page.url()).pathname).toBe(`${pfadErste}/kontakte`);
});

test("Links in neuen Tabs und das Teilen raten keine Firma", async () => {
  await gehe(page, `${PFAD}/kontakte`);
  const ziele = await page.locator('a[target="_blank"]').evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(ziele.filter((ziel) => /^\/(?!f\/|firmen)/.test(ziel))).toEqual([]);
  // Die App von vor der zweiten Firma teilt ohne Firma in der Adresse; die zuletzt geöffnete entscheidet nicht
  const geteilt = await page.request.post("/api/belege/teilen", {
    headers: { origin: new URL(page.url()).origin },
    multipart: { datei: { name: "beleg.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") } },
    maxRedirects: 0,
  });
  expect(geteilt.status()).toBe(303);
  await gehe(page, geteilt.headers()["location"]!);
  await expect(page.getByText(TEILEN_OHNE_FIRMA)).toBeVisible();
});

test("ein Scan, der auf Verbindung wartet, geht in seine Firma, auch wenn eine andere offen ist", async ({ browser }) => {
  test.setTimeout(120_000);
  const netz = await netzSchalter();
  const handy = await browser.newContext({
    storageState: await page.context().storageState(),
    serviceWorkers: "allow",
    proxy: netz.proxy,
    viewport: { width: 390, height: 844 },
  });
  const seite = await handy.newPage();
  await gehe(seite, `${PFAD}/belege/scannen?liste=true`);
  await seite.getByLabel("Ohne Netz scannen").check();
  await expect(seite.getByLabel("Ohne Netz scannen")).toBeEnabled();
  await expect(seite.getByLabel("Ohne Netz scannen")).toBeChecked();

  // Ohne Server kommt die Seite vom Gerät; die Firma steht in ihrer Adresse
  netz.stelle("aus");
  await seite.goto(`${PFAD}/belege/scannen`);
  await seite.getByLabel("Fotos auswählen").setInputFiles({ name: "bon.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser) });
  await seite.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(seite.getByRole("heading", { name: "Ein Beleg wartet auf Verbindung" })).toBeVisible();

  netz.stelle("scans-aus");
  await gehe(seite, `${pfadErste}/belege/scannen?liste=true`);
  await expect(seite.getByRole("heading", { name: "Keine Scans" })).toBeVisible();
  await expect(seite.getByText("Ein Scan wartet hier für")).toContainText(ZWEITE);

  // Offen ist die erste Firma, und von dort geht er hinaus
  netz.stelle("an");
  await gehe(seite, `${pfadErste}/belege`);
  const belege = async (pfad: string) => {
    await gehe(page, `${pfad}/belege?status=alle`);
    return page.locator('main a[href*="/belege/"]').filter({ hasText: /Scan/ }).count();
  };
  await expect.poll(() => belege(PFAD), { timeout: 30_000 }).toBe(1);
  expect(await belege(pfadErste)).toBe(0);
  await handy.close();
  await netz.schliessen();
});

async function einladen(pfad = PFAD): Promise<string> {
  await gehe(page, `${pfad}/einstellungen?bereich=sicherheit`);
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

/** Was eine Person von einer Adresse sieht, ohne die Kennung selbst: Zwei Firmen ohne Zugang müssen gleich aussehen */
async function antwortVon(seite: Page, firma: string, adresse: string) {
  const antwort = await seite.request.get(firma + adresse, { maxRedirects: 0 });
  const ohneKennung = (text: string) => text.replaceAll(firma.slice(3), "…");
  const { location, "content-type": art } = antwort.headers();
  const text = art?.startsWith("text/html") ? "" : ohneKennung(await antwort.text());
  return { status: antwort.status(), location: location && ohneKennung(location), art, text };
}

async function verraetKeineFirma(seite: Page): Promise<void> {
  for (const adresse of ["/", "/kontakte", "/login", "/api/logo", "/api/belege-zip", `/api/export/${YEAR}`, "/api/v1/kontakte", "/manifest.webmanifest"])
    expect(await antwortVon(seite, pfadErste, adresse), adresse).toEqual(await antwortVon(seite, "/f/gibt-es-nicht", adresse));
}

test("wer nur in die zweite eingeladen ist, kommt in keine andere und merkt nichts davon", async ({ browser }) => {
  const link = await einladen();
  const seite = await neuerBrowser(browser);
  await verraetKeineFirma(seite);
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
  await verraetKeineFirma(seite);
  await seite.context().close();

  const wieder = await neuerBrowser(browser);
  await anmelden(wieder, MITARBEITERIN);
  await angemeldet(wieder);
  await wieder.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`));
  await wieder.context().close();
});

test("mit der zweiten Firma gehört der Zugang nur noch der Person: Ein älterer Link für ein neues Passwort endet", async ({ browser }) => {
  await gehe(page, `${PFAD}/einstellungen?bereich=sicherheit`);
  await zugangAktion(page, MITARBEITERIN.name, "Link für neues Passwort");
  const feld = page.getByRole("textbox", { name: `Link für ein neues Passwort für ${MITARBEITERIN.name}` });
  await expect(feld).toHaveValue(/\/passwort-neu\//);
  const alterLink = await feld.inputValue();

  const einladung = await einladen(pfadErste);
  const seite = await neuerBrowser(browser);
  await anmelden(seite, MITARBEITERIN);
  await angemeldet(seite);
  await seite.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`));
  await warteAufSeite(seite);
  // Ihr Zugang entstand über eine Einladung, deren Link der Inhaber kannte: erst ein neues Passwort, dann die zweite Firma
  await gehe(seite, einladung);
  await seite.getByRole("button", { name: "Einladung annehmen" }).click();
  await seite.getByRole("link", { name: "Neues Passwort setzen" }).click();
  await warteAufSeite(seite);
  await seite.getByLabel("Neues Passwort", { exact: true }).fill(NEUES_PASSWORT);
  await seite.getByLabel("Neues Passwort bestätigen").fill(NEUES_PASSWORT);
  await seite.getByRole("button", { name: "Passwort setzen" }).click();
  await expect(seite.getByRole("heading", { name: "Passwort gesetzt" })).toBeVisible();
  await anmelden(seite, { ...MITARBEITERIN, password: NEUES_PASSWORT });
  await angemeldet(seite);
  await seite.waitForURL((adresse) => adresse.pathname.startsWith(`${PFAD}/`));
  await gehe(seite, einladung);
  await seite.getByRole("button", { name: "Einladung annehmen" }).click();
  await seite.waitForURL((adresse) => adresse.pathname.startsWith(`${pfadErste}/`));
  await expect(umschalter(seite)).toHaveAccessibleName(new RegExp(ERSTE));
  await gehe(seite, `${pfadErste}/zugang`);
  await expect(seite.getByText("„Passwort vergessen?“ erreicht dich gerade nicht")).toBeVisible();
  await seite.context().close();

  const fremde = await neuerBrowser(browser);
  await gehe(fremde, alterLink);
  await expect(fremde.getByText(PASSWORT_LINK_UNGUELTIG)).toBeVisible();
  await fremde.context().close();
  await gehe(page, `${PFAD}/einstellungen?bereich=sicherheit`);
  // Die Absage nennt den Grund nicht: Von der anderen Firma soll der Inhaber hier nichts erfahren
  await zugangAktion(page, MITARBEITERIN.name, "Link für neues Passwort");
  await expect(page.getByText("Für diesen Zugang geht das nur über „Passwort vergessen?“ auf der Anmeldeseite.")).toBeVisible();
  await expect(feld).toHaveCount(0);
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
