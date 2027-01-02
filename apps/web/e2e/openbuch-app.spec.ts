import { createHash, randomBytes } from "node:crypto";
import { type Browser, expect, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { SESSION, USER } from "./daten.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { gehe } from "./warten.ts";

/*
 * Die OpenBuch-App gegen die echten Seiten (docs/app.md): erlauben, im Browser verbinden, die Web-Ansicht der App öffnen und wieder trennen.
 * Die App selbst spielt hier der Test: Er tauscht den Code, öffnet die Einmaladresse mit ihrer Kennung und liest mit, was die Seite ihr sagt.
 */

const HANDY = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "de-DE" } as const;
const KENNUNG = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/150.0 Mobile Safari/537.36 OpenBuchApp/1.0.0 (android)";
const REDIRECT = "de.codext.openbuch://verbunden";

test.afterAll(async () => {
  const sql = testClient(databaseUrlFuer());
  await sql`delete from openbuch_app_geraete`;
  await sql`delete from openbuch_app_einstellung`;
  await sql.end();
});

/** Eigene Anmeldung: Zum Verbinden muss sie frisch sein, und die gemeinsame Sitzung ist es nicht */
async function frischAngemeldet(browser: Browser) {
  const kontext = await browser.newContext({ ...HANDY, extraHTTPHeaders: { "x-forwarded-for": "192.0.2.57" } });
  const page = await kontext.newPage();
  await gehe(page, "/login");
  await page.getByRole("button", { name: "Passwort verwenden" }).click();
  await page.getByLabel("E-Mail").fill(USER.email);
  await page.getByLabel("Passwort", { exact: true }).fill(USER.password);
  await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  return { kontext, page };
}

test("Handy verbinden, in der App arbeiten und wieder trennen", async ({ browser, baseURL }) => {
  const inhaber = await browser.newContext({ storageState: SESSION });
  const einstellungen = await inhaber.newPage();
  await gehe(einstellungen, "/handy");
  // Ab Werk aus: Der Inhaber erfährt, wo er sie erlaubt, und bekommt noch keinen Code
  await expect(einstellungen.getByRole("heading", { name: "OpenBuch-App" })).toBeVisible();
  await expect(einstellungen.getByRole("img", { name: /QR-Code mit der Adresse/ })).toHaveCount(0);
  await gehe(einstellungen, "/einstellungen?bereich=ki");
  await einstellungen.getByLabel("OpenBuch-App erlauben").check();
  await expect(einstellungen.getByText("Handys dürfen sich verbinden.")).toBeVisible();

  const { kontext, page } = await frischAngemeldet(browser);
  await gehe(page, "/handy");
  await expect(page.getByRole("img", { name: /QR-Code mit der Adresse/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "In der App öffnen" })).toHaveAttribute("href", /^de\.codext\.openbuch:\/\/verbinden\?adresse=http/);
  await expect(page.getByRole("link", { name: /Google Play/ })).toHaveAttribute("href", /id=de\.codext\.openbuch$/);
  await expect(page.getByText(/App Store/)).toHaveCount(0);

  const verifier = randomBytes(32).toString("base64url");
  const anfrage = new URLSearchParams({
    response_type: "code",
    client_id: "openbuch-app",
    redirect_uri: REDIRECT,
    scope: "belege:anlegen uebersicht:lesen app:sitzung app:mitteilungen",
    state: "abc",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    geraet: "Pixel von Kim",
  });
  await gehe(page, `/oauth/autorisieren?${anfrage}`);
  await expect(page.getByText("Pixel von Kim")).toBeVisible();
  await page.getByRole("button", { name: "Verbinden" }).tap();
  const zurueck = new URL((await page.getByRole("link", { name: "OpenBuch-App öffnen" }).getAttribute("href"))!);
  expect([zurueck.href.split("?")[0], zurueck.searchParams.get("state")]).toEqual([REDIRECT, "abc"]);

  const server = await browser.newContext({ baseURL: baseURL!, extraHTTPHeaders: { "x-forwarded-for": "192.0.2.58" } });
  const form = {
    grant_type: "authorization_code",
    code: zurueck.searchParams.get("code")!,
    code_verifier: verifier,
    client_id: "openbuch-app",
    redirect_uri: REDIRECT,
  };
  const { access_token } = await (await server.request.post("/api/oauth/token", { form })).json();
  const headers = { authorization: `Bearer ${access_token}` };
  const sitzung = async (ziel: string) => (await (await server.request.post("/api/app/sitzung", { headers, data: { ziel } })).json()).url as string;
  expect((await server.request.get("/api/app/kennzahlen?zeitraum=jahr", { headers })).status()).toBe(200);

  // Ein gewöhnlicher Browser kommt mit der Einmaladresse nicht hinein
  expect((await server.request.get(await sitzung("/belege"))).status()).toBe(403);

  const app = await browser.newContext({ ...HANDY, userAgent: KENNUNG });
  await app.addInitScript(() => {
    const ziel = window as unknown as { nachrichten: unknown[]; ReactNativeWebView: { postMessage: (text: string) => void } };
    ziel.nachrichten = [];
    ziel.ReactNativeWebView = { postMessage: (text) => void ziel.nachrichten.push(JSON.parse(text)) };
  });
  const ansicht = await app.newPage();
  const nachrichten = () => ansicht.evaluate(() => (window as unknown as { nachrichten: unknown[] }).nachrichten);
  await gehe(ansicht, await sitzung("/belege"));
  await expect(ansicht).toHaveURL(/\/belege$/);
  await ansicht.getByRole("button", { name: "Neu anlegen" }).tap();
  await ansicht.getByRole("navigation", { name: "Neu anlegen" }).getByRole("link", { name: "Beleg scannen" }).tap();
  await expect.poll(nachrichten).toEqual([{ art: "scannen" }]);
  await expect(ansicht).toHaveURL(/\/belege$/);
  // Eine Datei, die erst im Browser entsteht, und eine vom Server
  await ansicht.evaluate(() => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["a;b"], { type: "text/csv" }));
    link.download = "Export.csv";
    link.click();
    URL.revokeObjectURL(link.href);
    const datei = Object.assign(document.createElement("a"), { href: "/api/artikel/csv", textContent: "Artikel" });
    document.querySelector("main")!.prepend(datei);
    datei.click();
  });
  await expect
    .poll(async () => (await nachrichten()).slice(1).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
    .toEqual([
      { art: "daten", name: "Export.csv", base64: Buffer.from("a;b").toString("base64") },
      { art: "datei", url: "/api/artikel/csv", name: "csv" },
    ]);
  await gehe(ansicht, "/handy");
  await expect(ansicht.getByRole("heading", { name: "Deine Geräte" })).toBeVisible();
  await expect(ansicht.getByRole("img", { name: /QR-Code/ })).toBeHidden();
  await expect(ansicht.getByRole("heading", { name: "Vom iPhone teilen" })).toBeHidden();
  await expect(ansicht.getByLabel("App-Sperre")).toHaveCount(0);

  await gehe(page, "/zugang");
  await page.getByRole("button", { name: "Pixel von Kim trennen" }).tap();
  await expect(page.getByRole("heading", { name: "Geräte mit der OpenBuch-App" })).toHaveCount(0);
  await ansicht.goto("/belege");
  await expect(ansicht).toHaveURL(/\/login/);
  expect((await server.request.get("/api/app/verbindung", { headers })).status()).toBe(401);
  for (const offen of [inhaber, kontext, server, app]) await offen.close();
});
