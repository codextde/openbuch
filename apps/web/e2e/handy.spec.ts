import { type Browser, type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { passkeyHinzufuegen } from "./authenticator.ts";
import { SESSION, USER } from "./daten.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { gehe } from "./warten.ts";

/**
 * Die Web-App am Handy (docs/handy.md): Plus-Knopf, Mitteilung im Service Worker, App-Sperre mit Passkey und Kontakte aus
 * dem Telefonbuch. Ein Gerät wird hier nicht angemeldet, weil der Browser dafür den Push-Dienst seines Herstellers fragt;
 * Anmelden und Senden prüft push.test.ts mit einem nachgebauten Dienst.
 */

const HANDY = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: "de-DE",
  permissions: ["notifications"],
  serviceWorkers: "allow",
} satisfies BrowserContextOptions;
const handy = (browser: Browser) => browser.newContext({ ...HANDY, storageState: SESSION });

const mitDatenbank = async (tun: (sql: ReturnType<typeof testClient>) => Promise<unknown>) => {
  const sql = testClient(databaseUrlFuer());
  try {
    await tun(sql);
  } finally {
    await sql.end();
  }
};

test("Der Plus-Knopf legt an, auf Wunsch von links, und steht auf Formularen nicht im Weg", async ({ browser }) => {
  const kontext = await handy(browser);
  const page = await kontext.newPage();
  await gehe(page, "/");
  const plus = page.getByRole("button", { name: "Neu anlegen" });
  expect((await plus.boundingBox())!.x).toBeGreaterThan(195);

  await gehe(page, "/handy");
  await expect(plus).toBeHidden();
  await page.getByLabel("Plus-Knopf links").check();
  await gehe(page, "/kontakte");
  const kasten = (await plus.boundingBox())!;
  expect(kasten.x).toBeLessThan(195);
  expect(Math.min(kasten.width, kasten.height)).toBeGreaterThanOrEqual(44);
  await plus.tap();
  const menue = page.getByRole("navigation", { name: "Neu anlegen" });
  await expect(menue.getByRole("link")).toHaveText(["Rechnung", "Angebot", "Beleg scannen", "Kontakt"]);
  await menue.getByRole("link", { name: "Kontakt" }).tap();
  await expect(page).toHaveURL(/\/kontakte\/neu$/);
  await expect(menue).toBeHidden();
  await expect(plus).toBeHidden();
  await kontext.close();
});

test("Eine Mitteilung zeigt der Service Worker mit Titel, Text und Ziel an", async ({ browser, baseURL }) => {
  const kontext = await handy(browser);
  const page = await kontext.newPage();
  await gehe(page, "/handy");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Das Chromium der Tests kann keine Mitteilungen anzeigen; der Worker merkt sich deshalb, was er dem Browser gibt
  const worker = kontext.serviceWorkers()[0]!;
  await worker.evaluate(() => {
    const ziel = self as unknown as { registration: ServiceWorkerRegistration; gezeigt?: unknown };
    ziel.registration.showNotification = async (titel, optionen) => {
      ziel.gezeigt = [titel, optionen?.body, optionen?.data];
    };
  });
  const cdp = await kontext.newCDPSession(page);
  const anmeldung = new Promise<string>((gefunden) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => registrations[0] && gefunden(registrations[0].registrationId));
  });
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(baseURL!).origin,
    registrationId: await anmeldung,
    data: JSON.stringify({ titel: "Rechnung 2026-004 überfällig", text: "Kolberg Keramik", pfad: "/rechnungen" }),
  });
  await expect
    .poll(() => worker.evaluate(() => (self as unknown as { gezeigt?: unknown }).gezeigt))
    .toEqual(["Rechnung 2026-004 überfällig", "Kolberg Keramik", "/rechnungen"]);
  await kontext.close();
});

/** Stellt die Uhr der letzten Bedienung zurück, wie nach elf Minuten ohne Berührung */
const elfMinutenSpaeter = (page: Page) => page.evaluate(() => localStorage.setItem("openbuch-bedienung", String(Date.now() - 11 * 60_000)));

test("Die App-Sperre verdeckt die Seite, weist auch direkte Anfragen ab und lässt Eingaben stehen", async ({ browser }) => {
  // Eigene Anmeldung: Entsperren beendet die alte Sitzung, und die gemeinsame brauchen die übrigen Tests
  const kontext = await browser.newContext({ ...HANDY, extraHTTPHeaders: { "x-forwarded-for": "192.0.2.41" } });
  const page = await kontext.newPage();
  await gehe(page, "/login");
  await page.getByRole("button", { name: "Passwort verwenden" }).click();
  await page.getByLabel("E-Mail").fill(USER.email);
  await page.getByLabel("Passwort", { exact: true }).fill(USER.password);
  await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const cdp = await kontext.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
  });
  await gehe(page, "/zugang");
  await passkeyHinzufuegen(page, "Handy im Test");
  await gehe(page, "/handy");
  await page.getByLabel("App-Sperre").check();
  await expect(page.getByText("Die App-Sperre ist an.")).toBeVisible();

  await gehe(page, "/kontakte/neu");
  const name = page.getByLabel(/^Name/).first();
  await name.fill("Halb getippt GmbH");
  await elfMinutenSpaeter(page);
  const sperre = page.getByRole("dialog", { name: "OpenBuch ist gesperrt" });
  await expect(sperre).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(sperre).toBeVisible();
  await expect.poll(async () => (await page.request.post("/api/belege/scan")).status()).toBe(401);

  await sperre.getByRole("button", { name: "Mit Passkey entsperren" }).tap();
  await expect(sperre).toBeHidden();
  await expect(name).toHaveValue("Halb getippt GmbH");
  expect((await page.request.post("/api/belege/scan")).status()).not.toBe(401);

  // Der Scanner hat keine Navigation, aber dieselbe Sperre; ein Foto zählt als Bedienung, auch ohne Berührung
  await gehe(page, "/belege/scannen");
  const still = () => page.evaluate(() => Date.now() - Number(localStorage.getItem("openbuch-bedienung")));
  await expect.poll(still).toBeGreaterThan(2_000);
  await page.evaluate(() => localStorage.setItem("openbuch-bedienung", String(Date.now() - 5 * 60_000)));
  await page.getByLabel("Fotos auswählen").setInputFiles({ name: "bon.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(page.getByRole("heading", { name: "Eine Seite" })).toBeVisible();
  expect(await still()).toBeLessThan(60_000);
  await elfMinutenSpaeter(page);
  await expect(sperre).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Hochladen", exact: true })).toBeHidden();
  await sperre.getByRole("button", { name: "Mit Passkey entsperren" }).tap();
  await expect(page.getByRole("heading", { name: "Eine Seite" })).toBeVisible();
  await kontext.close();
  await mitDatenbank((sql) => sql`delete from passkey where name = 'Handy im Test'`);
});

test("Kontakte aus dem Telefonbuch: auswählen, übernehmen, beim zweiten Mal erkannt", async ({ browser }) => {
  const kontext = await handy(browser);
  const page = await kontext.newPage();
  const karte = (zeilen: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...zeilen, "END:VCARD"].join("\r\n");
  const datei = {
    name: "kontakte.vcf",
    mimeType: "text/vcard",
    buffer: Buffer.from(
      [
        karte(["N:Muster;Erika;;;", "FN:Erika Muster", "ORG:Telefonbuch Probe GmbH", "EMAIL:erika@telefonbuch.example"]),
        karte(["FN:Oma", "TEL:030 1234567"]),
      ].join("\r\n"),
    ),
  };
  await gehe(page, "/kontakte/telefonbuch");
  await page.getByLabel("vCard-Datei", { exact: true }).setInputFiles(datei);
  await expect(page.getByRole("heading", { name: "2 Kontakte gefunden" })).toBeVisible();
  await page.getByLabel("Oma").uncheck();
  await page.getByRole("button", { name: "1 Kontakt übernehmen" }).tap();
  await expect(page.getByText("1 Kontakt angelegt, dazu 1 Ansprechpartner.")).toBeVisible();
  // Am Rechner stehen die Knöpfe oben im Kopf statt in der Leiste
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel("vCard-Datei", { exact: true }).setInputFiles(datei);
  await expect(page.getByText("gibt es schon")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "1 Kontakt übernehmen" })).toBeVisible();
  await kontext.close();
  await mitDatenbank(async (sql) => {
    await sql`delete from contact_persons where contact_id in (select id from contacts where name = 'Telefonbuch Probe GmbH')`;
    await sql`delete from contacts where name = 'Telefonbuch Probe GmbH'`;
  });
});
