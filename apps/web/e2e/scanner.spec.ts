import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as weiter } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import postgres from "postgres";
import { SESSION } from "./daten.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { schreibeKamerabild } from "./kamerabild.ts";
import { gehe } from "./warten.ts";

/**
 * Belege scannen (docs/belege-scannen.md): Kamera, Zuschnitt, Durchsicht und Hochladen, dann ohne Netz mit Neustart des
 * Browsers. Das Netz ist ein Proxy, den der Test ausschaltet: `setOffline` gilt nicht für den Service Worker.
 */

const ordner = mkdtempSync(join(tmpdir(), "scanner-"));
const kamera = join(ordner, "kamera.y4m");
const sql = postgres(databaseUrlFuer(), { max: 1 });

/** `antwort-verloren`: Der Server bekommt den Scan, der Browser hört nichts mehr davon */
let netz: "an" | "aus" | "antwort-verloren" = "an";
const proxy = createServer((anfrage, antwort) => {
  if (netz === "aus") return void antwort.destroy();
  const ziel = new URL(anfrage.url ?? "/");
  const verschlucken = netz === "antwort-verloren" && ziel.pathname === "/api/belege/scan";
  const weitergabe = weiter(
    { host: ziel.hostname, port: ziel.port, path: ziel.pathname + ziel.search, method: anfrage.method, headers: anfrage.headers },
    (zurueck) => {
      if (verschlucken) return void zurueck.resume().on("end", () => antwort.destroy());
      antwort.writeHead(zurueck.statusCode ?? 502, zurueck.headers);
      zurueck.pipe(antwort);
    },
  );
  weitergabe.on("error", () => antwort.destroy());
  anfrage.pipe(weitergabe);
});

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
    // <-loopback>: Chromium nimmt localhost sonst am Proxy vorbei
    proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, bypass: "<-loopback>" },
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
  await new Promise<void>((bereit) => proxy.listen(0, "127.0.0.1", bereit));
  const [kontext] = await browserStarten();
  await kontext.addCookies((JSON.parse(readFileSync(SESSION, "utf8")) as { cookies: Parameters<BrowserContext["addCookies"]>[0] }).cookies);
  await kontext.close();
});
test.afterAll(async () => {
  await sql.end();
  await new Promise<void>((fertig) => proxy.close(() => fertig()));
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

  netz = "aus";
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
  netz = "antwort-verloren";
  [kontext, page] = await browserStarten();
  await page.goto("/belege/scannen?liste=true");
  await expect.poll(scans, { timeout: 20_000 }).toHaveLength(2);
  await expect(page.getByRole("heading", { name: "Ein Beleg wartet auf Verbindung" })).toBeVisible();

  netz = "an";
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
