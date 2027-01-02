import { expect, type Page, test } from "@playwright/test";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { gehe, mitServerAufrufen, warteAufHydrierung } from "./warten.ts";

/*
 * Ladenkasse mit Testkasse (docs/ladenkasse-einrichten.md, docs/ladenkasse-verkaufen.md): TSE verbinden, Kasse anlegen, bar und am
 * Kartengerät verkaufen, stornieren, abschließen, Export. TSE und Gerät sind nachgebaut (e2e/kasse-stub.ts); was sie signieren
 * und ablehnen, prüfen die Tests in src/server/modules/ladenkasse.
 */
test.describe.configure({ mode: "serial" });

const TABLET = { width: 1180, height: 820 };
const HANDY = { width: 390, height: 844 };
const LAPTOP = { width: 1440, height: 900 };
let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await einrichten(page);
  Object.assign(process.env, {
    DATABASE_URL: databaseUrlFuer("ladenkasse"),
    BETTER_AUTH_URL: `http://localhost:${portFuer("ladenkasse")}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  });
  const { createArticle } = await import("../src/server/modules/stammdaten/index.ts");
  const artikel = { unit: "Stk.", priceIncludesTax: true };
  await createArticle("system:ladenkasse-e2e", { ...artikel, number: "1", description: "Roggenbrot", unitPrice: 420, taxRate: 700, gtin: "4006381333931" });
  await createArticle("system:ladenkasse-e2e", { ...artikel, number: "2", description: "Kerze", unitPrice: 990, taxRate: 1900 });
  await createArticle("system:ladenkasse-e2e", { ...artikel, number: "3", description: "Briefmarke", unitPrice: 95, taxRate: 0 });
});

test.afterAll(async () => {
  const { closeDatabase } = await import("../src/server/db/index.ts");
  await closeDatabase();
  try {
    expect(pageErrors).toEqual([]);
  } finally {
    await page?.context().close();
  }
});

/** Lädt am Desktop und am Handy ohne waagrechtes Scrollen und ohne Verstöße gegen WCAG 2.2 AA */
async function pruefeSeite(pfad?: string) {
  if (pfad) await gehe(page, pfad);
  for (const groesse of [HANDY, TABLET]) {
    await page.setViewportSize(groesse);
    const ueber = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueber, `${page.url()} bei ${groesse.width} px`).toBeLessThanOrEqual(1);
    expect(await axeVerstoesse(page), `${page.url()} bei ${groesse.width} px`).toEqual([]);
  }
}

const summe = () => page.getByLabel("Summe", { exact: true });
const suche = () => page.getByLabel("Artikel suchen oder scannen");
const nachher = () => page.locator(".lk-danach");

/** Der Verkauf, der an der Kasse gerade läuft, und wie viele Zeilen der Server davon hat */
async function laufend() {
  const { db } = await import("../src/server/db/index.ts");
  const { ladenkassen } = await import("../src/server/db/openbuch/ladenkasse.ts");
  const { geltendePositionen, offenerVorgang } = await import("../src/server/modules/ladenkasse/ablauf/lesen.ts");
  const [kasse] = await db.select().from(ladenkassen);
  const vorgang = await offenerVorgang(kasse!.id);
  return { kasse: kasse!, vorgang, zeilen: vorgang ? (await geltendePositionen(vorgang.id)).length : 0 };
}

test("richtet TSE, Kasse und Kartengerät ein", async () => {
  await gehe(page, "/ladenkasse");
  await expect(page.getByRole("heading", { name: "Im Laden verkaufen" })).toBeVisible();
  await gehe(page, "/ladenkasse/einrichten");
  const form = page.getByRole("form", { name: "TSE von fiskaly verbinden" });
  await form.getByLabel("API-Key").fill("key_test");
  await form.getByLabel("API-Secret").fill("falsch");
  await form.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(form.getByRole("alert")).toContainText("fiskaly nimmt API-Key und API-Secret nicht an.");
  await form.getByLabel("API-Secret").fill("test_secret");
  await form.getByRole("button", { name: "Zugang prüfen" }).click();
  await bestaetigen(page, "Test-TSE einrichten");
  await expect(page.getByRole("heading", { name: "Nummern notieren" })).toBeVisible();
  await pruefeSeite();
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Notiert" }).click());
  const kasse = page.getByRole("form", { name: "Kasse anlegen" });
  await kasse.getByLabel("Name der Kasse").fill("Tresen");
  await mitServerAufrufen(page, () => kasse.getByRole("button", { name: "Kasse anlegen" }).click());
  await expect(page.getByText("Tresen (Testkasse)")).toBeVisible();

  await page.getByRole("button", { name: "Kartengerät" }).click();
  const geraet = page.getByRole("dialog", { name: "Kartengerät von Tresen" });
  await geraet.getByLabel("API-Schlüssel").fill("sup_sk_testkasse1");
  await geraet.getByLabel("Händlernummer").fill("MH4H92C7");
  await geraet.getByRole("button", { name: "Geräte suchen" }).click();
  await expect(geraet.getByText("Solo Tresen")).toBeVisible();
  await geraet.getByRole("button", { name: "Verbinden", exact: true }).click();
  await expect(page.getByText("Kartengerät „Solo Tresen“")).toBeVisible();
  // Ohne die Angabe am Artikel verkauft die Kasse ihn nicht, sie sagt es hier und lässt ihn am Tresen weg
  await expect(page.getByText(/verkauft einen Artikel mit 0 % Umsatzsteuer noch nicht: Briefmarke/)).toBeVisible();
  await pruefeSeite("/ladenkasse/einrichten");

  await page.getByRole("button", { name: "Weitere TSE" }).click();
  const weitere = page.getByRole("dialog", { name: "Weitere TSE" });
  const [fenster, feld] = [await weitere.boundingBox(), await weitere.getByLabel("API-Key").boundingBox()];
  expect(feld!.x - fenster!.x, "Das Formular klebt nicht am Rand des Dialogs").toBeGreaterThan(12);
  await page.keyboard.press("Escape");
  await expect(weitere).toBeHidden();
});

test("verkauft bar mit Tipp, Scanner und Tastatur", async () => {
  await page.setViewportSize(TABLET);
  await gehe(page, "/ladenkasse/verkaufen");
  await expect(page.getByText("Testkasse: kein Verkauf ist echt")).toBeVisible();
  await page.getByRole("button", { name: /^Roggenbrot/ }).click();
  // Scanner: schnelle Tasten und Enter, ohne dass jemand ein Feld antippt
  await page.keyboard.type("4006381333931");
  await page.keyboard.press("Enter");
  await suche().fill("3*");
  await page.keyboard.press("Enter");
  await suche().fill("kerze");
  await page.keyboard.press("Enter");
  await expect(summe()).toHaveText(/38,10/);
  await page.getByRole("button", { name: "Kerze: einen weniger" }).click();
  await expect(summe()).toHaveText(/28,20/);
  await pruefeSeite();
  await page.setViewportSize(TABLET);
  // Ohne Scrollen zahlen: Der Knopf steht im Bild
  const bar = page.getByRole("button", { name: "Bar", exact: true });
  await expect(bar).toBeInViewport({ ratio: 1 });
  await bar.click();
  const dialog = page.getByRole("dialog", { name: "Bar bezahlen" });
  await dialog.getByRole("button", { name: /^30/ }).click();
  await expect(dialog).toBeHidden();
  await expect(nachher()).toContainText("Beleg 1: 28,20");
  await expect(nachher()).toContainText(/Rückgeld\s*1,80/);
});

test("verkauft mit Karte am verbundenen Gerät", async () => {
  await page.getByRole("button", { name: "Freier Betrag" }).click();
  const frei = page.getByRole("dialog", { name: "Freier Betrag" });
  await frei.getByLabel("Betrag (€)").fill("12,50");
  await frei.getByLabel("Bezeichnung").fill("Adventsgesteck");
  await frei.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(summe()).toHaveText(/12,50/);
  await page.getByRole("button", { name: "Karte", exact: true }).click();
  // Der nachgebaute Kunde zahlt sofort; der Beleg entsteht von selbst
  await expect(nachher()).toContainText("Beleg 2: 12,50");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("kassiert nur einmal, wenn zwischen Tablet und OpenBuch die Verbindung abreißt", async () => {
  // Die Anfrage kommt an, die Antwort nicht
  const verlorene = { noch: 0 };
  await page.route("**/_serverFn/**", async (route) => {
    if (verlorene.noch === 0 || route.request().method() !== "POST") return route.continue();
    verlorene.noch -= 1;
    await route.fetch();
    return route.abort("connectionreset");
  });
  await page.getByRole("button", { name: /^Roggenbrot/ }).click();
  await expect.poll(async () => (await laufend()).zeilen).toBe(1);
  verlorene.noch = 1;
  // Die erste Anfrage bekommt keine Antwort, erst die zweite, die der Bildschirm von selbst schickt
  const zweite = page.waitForResponse((antwort) => antwort.url().includes("/_serverFn/") && antwort.request().method() === "POST");
  await page.getByRole("button", { name: /^Kerze/ }).click();
  await zweite;
  expect([verlorene.noch, (await laufend()).zeilen]).toEqual([0, 2]);
  await expect(summe()).toHaveText(/14,10/);
  await page.getByRole("button", { name: "Bar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Bar bezahlen" });
  verlorene.noch = 1;
  await dialog.getByRole("button", { name: "Passend" }).click();
  await expect(dialog.getByRole("alert")).toContainText("OpenBuch antwortet nicht. Tippe gleich noch einmal darauf");
  await dialog.getByRole("button", { name: "Passend" }).click();
  await expect(dialog).toBeHidden();
  await expect(nachher()).toContainText("Beleg 3: 14,10");
  await page.unroute("**/_serverFn/**");

  // OpenBuch startet neu: Solange antwortet Caddy davor, mit 502 und ohne Inhalt
  const neustart = { noch: 1 };
  await page.route("**/_serverFn/**", (route) => {
    if (neustart.noch === 0 || route.request().method() !== "POST") return route.continue();
    neustart.noch -= 1;
    return route.fulfill({ status: 502, body: "" });
  });
  await page.getByRole("button", { name: /^Kerze/ }).click();
  await expect.poll(async () => [neustart.noch, (await laufend()).zeilen]).toEqual([0, 1]);
  await page.getByRole("button", { name: "Bar", exact: true }).click();
  neustart.noch = 1;
  await dialog.getByRole("button", { name: "Passend" }).click();
  await expect(dialog.getByRole("alert")).toContainText("OpenBuch antwortet nicht. Tippe gleich noch einmal darauf");
  await dialog.getByRole("button", { name: "Passend" }).click();
  await expect(nachher()).toContainText("Beleg 4: 9,90");
  await page.unroute("**/_serverFn/**");
  const { db } = await import("../src/server/db/index.ts");
  const { ladenkasseBons } = await import("../src/server/db/openbuch/ladenkasse.ts");
  expect(await db.$count(ladenkasseBons)).toBe(4);
});

/** So steht es in der Datenbank, wenn der Server nach dem Ende des Verkaufs und vor dem Signieren ausfällt; danach neu geladen */
async function absturz(art: Parameters<typeof import("../src/server/modules/ladenkasse/ablauf/beleg-schreiben.ts").merkeZahlversuch>[3]) {
  await page.getByRole("button", { name: /^Kerze/ }).click();
  await expect.poll(async () => (await laufend()).zeilen).toBe(1);
  const { withActor } = await import("../src/server/db/actor.ts");
  const { merkeZahlversuch } = await import("../src/server/modules/ladenkasse/ablauf/beleg-schreiben.ts");
  const { vorgang } = await laufend();
  const actor = "system:ladenkasse-e2e";
  await withActor(actor, (tx) => merkeZahlversuch(tx, actor, vorgang!, art, new Date()));
  await page.reload();
  await warteAufHydrierung(page);
}

test("stellt nach einem Absturz den Beleg fertig und zeigt den bezahlten Korb nicht noch einmal", async () => {
  await absturz({ ergebnis: "beleg", zahlungen: [{ art: "Bar", name: "Bar", betrag: 990 }], gegeben: null });
  await expect(page.getByRole("heading", { name: "Der letzte Verkauf ist bezahlt, sein Beleg fehlt noch" })).toBeVisible();
  await page.getByRole("button", { name: "Beleg erstellen" }).click();
  await expect(nachher()).toContainText("Beleg 5: 9,90");
  await expect(summe()).toHaveText(/^0,00/);
  await expect(page.getByRole("button", { name: "Bar", exact: true })).toBeDisabled();

  // Ein Abbruch ohne Beleg ist nicht bezahlt, und so steht es auch da
  await absturz({ ergebnis: "abbruch" });
  await expect(page.getByRole("heading", { name: "Der letzte Verkauf ist abgebrochen, sein Beleg fehlt noch" })).toBeVisible();
  await expect(page.getByText("Kassiert ist damit nichts.")).toBeVisible();
  await page.getByRole("button", { name: "Beleg erstellen" }).click();
  await expect(summe()).toHaveText(/^0,00/);
  await expect(nachher()).toContainText("Beleg 5: 9,90");
});

test("sagt nach einer verlorenen Antwort, was erfasst ist, statt den geänderten Betrag als gespeichert zu melden", async () => {
  const verlorene = { noch: 1 };
  await page.route("**/_serverFn/**", async (route) => {
    if (verlorene.noch === 0 || route.request().method() !== "POST") return route.continue();
    verlorene.noch -= 1;
    await route.fetch();
    return route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Geld bewegen" }).click();
  const dialog = page.getByRole("dialog", { name: "Geld bewegen" });
  await dialog.getByRole("combobox", { name: "Was passiert mit dem Geld?" }).click();
  await page.getByRole("option", { name: "Geld von der Bank" }).click();
  await dialog.getByLabel("Betrag (€)").fill("5,00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByRole("alert")).toContainText("OpenBuch antwortet nicht.");
  await dialog.getByLabel("Betrag (€)").fill("6,00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByRole("alert")).toContainText(/^Beleg 7 steht schon fest: Geld von der Bank, 5,00.€\. Deine Änderung ist nicht erfasst\.$/);
  await expect(dialog.getByRole("link", { name: "öffne ihn und storniere ihn" })).toHaveAttribute("href", /\/ladenkasse\/beleg\//);
  await pruefeSeite();
  await dialog.getByRole("button", { name: "Zusätzlich erfassen" }).click();
  await expect(nachher()).toContainText("Beleg 8: 6,00");
  await page.unroute("**/_serverFn/**");
});

test("zeigt und storniert einen Beleg", async () => {
  await pruefeSeite("/ladenkasse");
  await page.getByRole("link", { name: "1", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Kassenbeleg 1 (Test)" })).toBeVisible();
  await expect(page.locator(".lk-bon")).toContainText("TEST, kein Beleg");
  await pruefeSeite();
  await page.setViewportSize(LAPTOP);
  await page.getByRole("button", { name: "Stornieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Beleg 1 stornieren" });
  await dialog.getByLabel("Grund").fill("Falscher Artikel");
  await dialog.getByRole("button", { name: "Stornieren" }).click();
  await expect(page.getByText("Storniert mit Beleg 9.")).toBeVisible();
});

test("zeigt einen Ausfall der TSE, bis der Inhaber ihn gesehen hat", async () => {
  // Aus diesem Prozess kommt nichts bei der TSE des Servers an: für die Kasse ein Ausfall, der Abbruch bleibt ohne Signatur
  const { erfasse, brichAb } = await import("../src/server/modules/ladenkasse/index.ts");
  const { fangeFiskalyAb, testFiskaly } = await import("../src/server/modules/ladenkasse/test/fiskaly.ts");
  const fiskaly = testFiskaly();
  fiskaly.stoere(() => ({ art: "status", status: 503 }));
  const zurueck = fangeFiskalyAb(fiskaly);
  const actor = { id: "system:ladenkasse-e2e", name: "Lea" };
  const { kasse } = await laufend();
  const vorgangId = crypto.randomUUID();
  const was = { art: "frei" as const, text: "Honig", betrag: 500, steuer: "ermaessigt" as const };
  await erfasse(actor, { kasseId: kasse.id, vorgangId, position: { id: crypto.randomUUID(), was } });
  await brichAb(actor.id, vorgangId);
  zurueck();
  await gehe(page, "/ladenkasse");
  await expect(page.getByRole("alert")).toContainText("ausgefallen: fiskaly ist gerade überlastet");

  // Der nächste Verkauf beendet ihn
  await gehe(page, "/ladenkasse/verkaufen");
  await page.getByRole("button", { name: /^Kerze/ }).click();
  await page.getByRole("button", { name: "Bar", exact: true }).click();
  await page.getByRole("dialog", { name: "Bar bezahlen" }).getByRole("button", { name: "Passend" }).click();
  await expect(nachher()).toContainText("Beleg 11: 9,90");
  await pruefeSeite("/ladenkasse");
  const hinweis = page.getByRole("status").filter({ hasText: "1 Beleg trägt deshalb keine Signatur." });
  await expect(hinweis.getByRole("link", { name: "Liste der Ausfälle" })).toHaveAttribute("href", "/ladenkasse/finanzamt#lk-ausfaelle");
  await hinweis.getByRole("button", { name: "Gesehen" }).click();
  await expect(hinweis).toBeHidden();
});

test("schließt den Tag ab und gibt die Daten für die Prüfung heraus", async () => {
  await gehe(page, "/ladenkasse/verkaufen");
  await page.getByRole("link", { name: "Abschließen" }).click();
  await expect(page.getByRole("heading", { name: /^Kassentag/ })).toBeVisible();
  await pruefeSeite();
  await page.getByLabel("Gezähltes Bargeld (€)").fill("55,80");
  await expect(page.getByText("Differenz +1,00")).toBeVisible();
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Tag abschließen" }).click());
  await expect(page.getByRole("heading", { name: "Letzte Abschlüsse" })).toBeVisible();
  await expect(page.getByText("Seit dem letzten Abschluss war nichts an dieser Kasse.")).toBeVisible();
  await expect(page.getByText("Abschluss 1 ist fertig.")).toBeVisible();
  await pruefeSeite();

  // Gleich nach dem Abschluss und in der Liste: das Blatt zum Drucken und als PDF
  const drucken = page.getByRole("button", { name: "Abschluss 1 drucken" });
  await expect(drucken).toHaveCount(2);
  await drucken.last().click();
  const blatt = page.locator(".lk-bon-druck");
  for (const text of [
    "TEST, kein Beleg",
    "Tagesabschluss 1",
    "Belege1 bis 12",
    "Laut Kasse54,80",
    "Gezählt55,80",
    "Differenz+1,00",
    "Belege ohne Signatur der TSE1",
  ])
    await expect(blatt).toContainText(text);
  const pdf = await page.request.get((await page.getByRole("link", { name: "Abschluss 1 als PDF" }).last().getAttribute("href"))!);
  expect([pdf.status(), pdf.headers()["content-type"], (await pdf.body()).subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"]);

  await pruefeSeite("/ladenkasse/finanzamt");
  await page.getByRole("button", { name: "Vorbereiten" }).click();
  const datei = page.getByRole("link", { name: "Herunterladen" });
  await expect(datei).toBeVisible();
  // Was auffällt, steht vor dem Herunterladen da und genauso in der Datei
  await expect(page.getByRole("group", { name: /^Probesignaturen ohne Verkauf/ }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Testkassen in dieser Firma" })).toContainText("„Tresen“");
  await pruefeSeite();
  const antwort = await page.request.get((await datei.getAttribute("href"))!);
  expect(antwort.status()).toBe(200);
  expect((await antwort.body()).subarray(0, 2).toString()).toBe("PK");
});

test("bucht von der Testkasse nichts in die Bücher", async () => {
  const { db, schema } = await import("../src/server/db/index.ts");
  expect(await db.select().from(schema.cashEntries)).toEqual([]);
  expect(await db.select().from(schema.journalEntries)).toEqual([]);
});
