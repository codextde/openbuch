import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import postgres from "postgres";
import { SESSION } from "./daten.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { schreibeKamerabild } from "./kamerabild.ts";
import { netzSchalter } from "./netz.ts";
import { gehe } from "./warten.ts";

/**
 * Belege scannen (docs/belege-scannen.md): Kamera, Zuschnitt, Durchsicht und Hochladen, dann ohne Netz mit Neustart des
 * Browsers. Das Netz schaltet der Test aus (netz.ts).
 */

const ordner = mkdtempSync(join(tmpdir(), "scanner-"));
const kamera = join(ordner, "kamera.y4m");
const sql = postgres(databaseUrlFuer(), { max: 1 });
// let: der Proxy steht erst, wenn der Durchlauf beginnt
let netz: Awaited<ReturnType<typeof netzSchalter>>;

async function browserStarten(): Promise<[BrowserContext, Page]> {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const kontext = await chromium.launchPersistentContext(join(ordner, "profil"), {
    ...(executablePath ? { executablePath } : {}),
    baseURL: `http://localhost:${portFuer()}`,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "de-DE",
    permissions: ["camera"],
    serviceWorkers: "allow",
    proxy: netz.proxy,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${kamera}`],
  });
  return [kontext, kontext.pages()[0] ?? (await kontext.newPage())];
}

/** Läuft im Browser: wie viele Einträge der Scanner auf dem Gerät hat */
function aufDemGeraet() {
  return new Promise<Record<string, number>>((ok, fehler) => {
    const anfrage = indexedDB.open("openbuch-scanner");
    anfrage.onerror = () => fehler(anfrage.error);
    anfrage.onsuccess = () => {
      const db = anfrage.result;
      const tx = db.transaction([...db.objectStoreNames]);
      const zahlen = [...db.objectStoreNames].map((name) => [name, tx.objectStore(name).count()] as const);
      tx.oncomplete = () => {
        ok(Object.fromEntries(zahlen.map(([name, zahl]) => [name, zahl.result])));
        db.close();
      };
    };
  });
}

const scans = async () => (await sql`select id from documents where external_source = 'openbuch-scan'`).map((z) => z.id as string);

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  schreibeKamerabild(kamera);
  netz = await netzSchalter();
  const [kontext] = await browserStarten();
  await kontext.addCookies((JSON.parse(readFileSync(SESSION, "utf8")) as { cookies: Parameters<BrowserContext["addCookies"]>[0] }).cookies);
  await kontext.close();
});
test.afterAll(async () => {
  await sql.end();
  await netz.schliessen();
  rmSync(ordner, { recursive: true, force: true });
});

test("Zwei Seiten scannen: Die Kamera löst selbst aus, dann zuschneiden, drehen, hochladen", async () => {
  test.setTimeout(120_000);
  const [kontext, page] = await browserStarten();
  await gehe(page, "/belege");
  await page.getByRole("link", { name: "Beleg scannen" }).click();
  await expect(page.getByText("Seite 1 aufgenommen")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Seite 2 aufgenommen")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Weiter" }).click();

  await expect(page.getByRole("heading", { name: "Seite 2 von 2" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Seite 2" })).toBeVisible();
  await page.getByRole("button", { name: "Schwarz-Weiß" }).click();
  await page.getByRole("button", { name: "Drehen" }).click();
  await page.getByRole("button", { name: "Zuschneiden" }).click();
  const ecke = page.getByRole("button", { name: "Ecke oben links" });
  const vorher = (await ecke.boundingBox())!;
  await ecke.press("Shift+ArrowRight");
  await expect.poll(async () => (await ecke.boundingBox())!.x).toBeGreaterThan(vorher.x + 5);
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Hochladen", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  expect(await scans()).toHaveLength(1);
  await page.getByRole("link", { name: "Öffnen" }).click();
  await expect(page).toHaveURL(/\/belege\/[0-9a-f-]{36}$/);
  await kontext.close();
});

test("Ohne Netz: Angefangenes und Fertiges übersteht den Neustart und kommt genau einmal an", async () => {
  test.setTimeout(180_000);
  let [kontext, page] = await browserStarten();
  await gehe(page, "/belege/scannen?liste=true");
  await page.getByLabel("Ohne Netz scannen").check();
  // Gesperrt, bis der Service Worker die Seite für unterwegs geladen hat
  await expect(page.getByLabel("Ohne Netz scannen")).toBeEnabled();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeChecked();

  netz.stelle("aus");
  await page.goto("/belege/scannen");
  await expect(page.getByText("Seite 1 aufgenommen")).toBeVisible({ timeout: 20_000 });
  await kontext.close();

  [kontext, page] = await browserStarten();
  await page.goto("/belege/scannen");
  await expect(page.getByText("Diesen Beleg hattest du angefangen.")).toBeVisible();
  await page.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ein Beleg wartet auf Verbindung" })).toBeVisible();
  await kontext.close();
  expect(await scans()).toHaveLength(1);

  // Der Server legt ihn an, die Antwort geht unterwegs verloren: Für das Gerät wartet er noch
  netz.stelle("antwort-verloren");
  [kontext, page] = await browserStarten();
  await page.goto("/belege/scannen?liste=true");
  await expect.poll(scans, { timeout: 20_000 }).toHaveLength(2);
  await expect(page.getByRole("heading", { name: "Ein Beleg wartet auf Verbindung" })).toBeVisible();

  netz.stelle("an");
  await page.getByRole("button", { name: "Jetzt hochladen" }).click();
  await expect(page.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  expect(await scans()).toHaveLength(2);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Keine Scans" })).toBeVisible();

  await page.getByLabel("Ohne Netz scannen").uncheck();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeEnabled();
  expect(await page.evaluate(aufDemGeraet)).toEqual({ reihe: 0, schluessel: 0, seiten: 0 });
  await kontext.close();
});

const eingeschaltet = async (page: Page) => {
  await gehe(page, "/belege/scannen?liste=true");
  await page.getByLabel("Ohne Netz scannen").check();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeEnabled();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeChecked();
};
const SEITEN = /^(?:Eine Seite|Seite \d+ von \d+)$/;
/** Bis zur Durchsicht: Danach nimmt die Kamera nichts mehr auf; gibt die Zahl der Seiten zurück */
const aufgenommen = async (page: Page) => {
  await expect(page.getByText(/^Seite \d+ aufgenommen$/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Weiter" }).click();
  const titel = await page.getByRole("heading", { name: SEITEN }).textContent();
  return titel === "Eine Seite" ? 1 : Number(titel?.split(" ").at(-1));
};
const hochladen = (page: Page) => page.getByRole("button", { name: "Hochladen", exact: true }).click();

test("Zwei Fenster scannen gleichzeitig: Jedes behält seinen Beleg", async () => {
  test.setTimeout(180_000);
  const vorher = (await scans()).length;
  const [kontext, erstes] = await browserStarten();
  await eingeschaltet(erstes);
  await erstes.goto("/belege/scannen");
  const seitenErstes = await aufgenommen(erstes);

  const zweites = await kontext.newPage();
  await zweites.goto("/belege/scannen");
  const seitenZweites = await aufgenommen(zweites);
  await expect(zweites.getByText("Diesen Beleg hattest du angefangen.")).toBeHidden();
  expect(await erstes.evaluate(aufDemGeraet)).toMatchObject({ seiten: seitenErstes + seitenZweites });

  // Ändern, Ordnen und Fertigstellen im einen Fenster lässt die Seiten des anderen stehen
  await erstes.bringToFront();
  await erstes.getByRole("button", { name: "Drehen" }).click();
  await hochladen(erstes);
  await expect(erstes.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  await expect.poll(() => erstes.evaluate(aufDemGeraet)).toMatchObject({ seiten: seitenZweites });
  // click statt uncheck: Der Haken kommt mit der Absage zurück
  await erstes.getByLabel("Ohne Netz scannen").click();
  await expect(erstes.getByRole("alert")).toContainText("liegt noch ein angefangener Beleg");

  await zweites.close();
  await erstes.goto("/belege/scannen");
  await expect(erstes.getByText("Diesen Beleg hattest du angefangen.")).toBeVisible();
  await expect(erstes.getByRole("heading", { name: seitenZweites === 1 ? "Eine Seite" : `Seite 1 von ${seitenZweites}` })).toBeVisible();
  await hochladen(erstes);
  await expect(erstes.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  expect(await scans()).toHaveLength(vorher + 2);
  await kontext.close();
});

test("Ohne Netz zeigt der Scanner nach dem Abmelden nur, wie viele Belege warten, und nimmt neue auf", async () => {
  test.setTimeout(180_000);
  const vorher = (await scans()).length;
  const [kontext, app] = await browserStarten();
  await eingeschaltet(app);
  await gehe(app, "/belege");
  netz.stelle("aus");
  const page = await kontext.newPage();
  await page.goto("/belege/scannen");
  await aufgenommen(page);
  await hochladen(page);
  await expect(page.getByRole("heading", { name: "Ein Beleg wartet auf Verbindung" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^PDF vom Scan/ })).toBeVisible();
  await page.goto("/belege/scannen");
  await aufgenommen(page);

  await app.getByRole("button", { name: "Menü" }).click();
  await app.getByRole("button", { name: "Abmelden" }).click();
  // Der angefangene Beleg verschwindet auch im schon offenen Fenster
  await expect(page.getByRole("heading", { name: SEITEN })).toBeHidden();
  await page.goto("/belege/scannen?liste=true");
  await expect(page.getByText("Diesen Beleg hattest du angefangen.")).toBeHidden();
  await aufgenommen(page);
  await hochladen(page);
  await expect(page.getByRole("heading", { name: "2 Belege warten auf Verbindung" })).toBeVisible();
  await expect(page.getByText("Ansehen kannst du die Scans auf diesem Gerät erst wieder")).toBeVisible();
  await expect(page.getByRole("button", { name: /^PDF vom Scan/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Scan .* löschen$/ })).toHaveCount(0);
  await page.close();

  // Die Sitzung lebt noch, das Abmelden kam ohne Netz nicht an: Die App öffnet den Scanner wieder
  netz.stelle("an");
  await gehe(app, "/belege");
  // Erst wenn das Gerät die Antwort kennt: Vorher schickte das nächste Fenster den Scan noch einmal
  await expect.poll(() => app.evaluate(aufDemGeraet), { timeout: 30_000 }).toMatchObject({ reihe: 0 });
  expect(await scans()).toHaveLength(vorher + 2);
  await app.goto("/belege/scannen");
  await expect(app.getByText("Diesen Beleg hattest du angefangen.")).toBeVisible();
  await hochladen(app);
  await expect(app.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  expect(await scans()).toHaveLength(vorher + 3);
  await app.getByLabel("Ohne Netz scannen").uncheck();
  await expect(app.getByLabel("Ohne Netz scannen")).not.toBeChecked();
  await kontext.close();
});

test("Ausgeschaltet und ohne Netz wartet der Beleg im Fenster, und der Schalter nennt den Grund", async () => {
  test.setTimeout(120_000);
  const [kontext, page] = await browserStarten();
  await gehe(page, "/belege/scannen");
  await aufgenommen(page);
  netz.stelle("aus");
  await hochladen(page);
  await expect(page.getByText("Lass dieses Fenster offen, bis die Belege hochgeladen sind.")).toBeVisible();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeDisabled();
  await expect(page.getByText("Einschalten geht erst, wenn OpenBuch wieder erreichbar ist")).toBeVisible();
  netz.stelle("an");
  await page.getByRole("button", { name: "Jetzt hochladen" }).click();
  await expect(page.getByRole("heading", { name: "Beleg hochgeladen" })).toBeVisible();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeEnabled();
  await kontext.close();
});

test("Ist der Speicher beim Einschalten nach dem ersten Beleg voll, bleiben beide in der Liste", async () => {
  test.setTimeout(120_000);
  const [kontext, page] = await browserStarten();
  await page.addInitScript(() => {
    const holen = window.fetch;
    window.fetch = (ziel, angaben) =>
      String(ziel).endsWith("/api/belege/scan")
        ? Promise.resolve(new Response("Der Monat ist schon festgeschrieben.", { status: 422, headers: { "content-type": "text/plain" } }))
        : holen(ziel, angaben);
    const put = IDBObjectStore.prototype.put;
    // let: der erste Beleg passt noch auf das Gerät
    let belege = 0;
    IDBObjectStore.prototype.put = function (...werte) {
      if (this.name === "reihe" && ++belege > 1) throw new DOMException("voll", "QuotaExceededError");
      return put.apply(this, werte);
    };
  });
  await gehe(page, "/belege/scannen");
  await aufgenommen(page);
  await hochladen(page);
  await expect(page.getByRole("heading", { name: "Ein Beleg wurde nicht angenommen" })).toBeVisible();
  await page.getByRole("button", { name: "Nächster Beleg" }).click();
  await aufgenommen(page);
  await hochladen(page);
  await expect(page.getByRole("heading", { name: "2 Belege wurden nicht angenommen" })).toBeVisible();

  await page.getByLabel("Ohne Netz scannen").check();
  await expect(page.getByText("Der Speicher dieses Browsers nimmt nichts mehr auf.")).toBeVisible();
  await expect(page.getByLabel("Ohne Netz scannen")).toBeChecked();
  await expect(page.getByRole("heading", { name: "2 Belege wurden nicht angenommen" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^PDF vom Scan/ })).toHaveCount(2);
  await kontext.close();
});
