import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ANONYMOUS, SESSION } from "./daten.ts";
import { fokusAuf, gehe } from "./warten.ts";

/**
 * Die eingebaute Hilfe unter /hilfe/ (website/openbuch, src/server/hilfe.ts): ohne Anmeldung, ohne Anfrage nach außen, mit
 * Suche, hell, dunkel und am Handy, und die Wege aus der App dorthin. Braucht den gebauten Server (E2E_SERVER_COMMAND); der
 * Entwicklungsserver liefert die Hilfe nur nach `bun website/openbuch/bauen.ts`.
 */

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
/** Zusammen jede Bauart: Karten, Tabellen mit Checkliste, Aufnahme und Hinweise, Code, eigenes Formular, Diagramm */
const SEITEN = [
  "/hilfe/",
  "/hilfe/umsteigen-lexware-office.html",
  "/hilfe/bank.html",
  "/hilfe/api.html",
  "/hilfe/compose-generator.html",
  "/hilfe/architektur-datenmodell.html",
];

async function verstoesse(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.failureSummary?.split("\n").slice(1).join(" ") ?? ""}`.trim()));
}

/** Meldet Fehler, von der CSP Geblocktes und jede Anfrage an einen anderen Server */
function beobachten(page: Page, baseURL: string): string[] {
  const auffaellig: string[] = [];
  page.on("pageerror", (fehler) => auffaellig.push(fehler.message));
  page.on("console", (meldung) => {
    if (meldung.type() === "error") auffaellig.push(meldung.text());
  });
  page.on("request", (anfrage) => {
    if (/^https?:/.test(anfrage.url()) && !anfrage.url().startsWith(baseURL)) auffaellig.push(anfrage.url());
  });
  return auffaellig;
}

test.describe("ohne Anmeldung", () => {
  test.use(ANONYMOUS);

  for (const modus of ["hell", "dunkel"]) {
    test(`Seiten der Hilfe laden ohne Verstöße, ${modus}, am Desktop und am Handy`, async ({ page, baseURL }) => {
      const auffaellig = beobachten(page, baseURL!);
      await page.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
      for (const seite of SEITEN) {
        await page.setViewportSize({ width: 1440, height: 900 });
        expect((await page.goto(seite))?.status(), seite).toBe(200);
        // Die Wahl aus der App gilt auch hier
        await expect(page.locator("html")).toHaveAttribute("data-theme", modus === "dunkel" ? "dark" : "light");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await verstoesse(page), `${seite} (Desktop)`).toEqual([]);
        await page.setViewportSize({ width: 390, height: 844 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
          `${seite} passt aufs Handy`,
        ).toBeLessThanOrEqual(1);
        expect(await verstoesse(page), `${seite} (Handy)`).toEqual([]);
      }
      expect(auffaellig).toEqual([]);
    });
  }

  test("Suche mit der Tastatur, Sprunglink und fehlende Seite", async ({ page, baseURL }) => {
    const auffaellig = beobachten(page, baseURL!);
    await page.goto("/hilfe/");
    await page.keyboard.press("Tab");
    await fokusAuf(page, page.getByRole("link", { name: "Zum Inhalt springen" }));

    await page.keyboard.press("ControlOrMeta+k");
    const suche = page.getByRole("dialog", { name: "Suchen" });
    await suche.getByRole("textbox").fill("Rechnung stornieren");
    const treffer = suche.getByRole("link", { name: "Rechnung stornieren und korrigieren" }).first();
    await expect(treffer).toBeVisible();
    expect(await verstoesse(page), "Suche mit Treffern").toEqual([]);
    await treffer.click();
    await expect(page.getByRole("heading", { level: 1, name: "Rechnung stornieren und korrigieren" })).toBeVisible();
    expect(auffaellig).toEqual([]);

    const fehlt = await page.goto("/hilfe/gibt-es-nicht.html");
    expect(fehlt?.status()).toBe(404);
    await expect(page.getByRole("link", { name: "Zu OpenBuch" }).first()).toBeVisible();
  });
});

test.describe("aus der App", () => {
  test.use({ storageState: SESSION });

  test("Das Menü führt zur Hilfe der offenen Seite, auch nach dem Wechsel und in den Einstellungen", async ({ page, context }) => {
    const hilfe = page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Hilfe zu dieser Seite" });
    await gehe(page, "/kasse");
    await expect(hilfe).toHaveAttribute("href", "/hilfe/kasse.html");
    await page.getByRole("link", { name: "Fristen", exact: true }).click();
    await expect(hilfe).toHaveAttribute("href", "/hilfe/fristen.html");
    await gehe(page, "/einstellungen?bereich=elster");
    await expect(hilfe).toHaveAttribute("href", "/hilfe/einrichtung-elster.html");

    const neuerTab = context.waitForEvent("page");
    await hilfe.click();
    await expect((await neuerTab).getByRole("heading", { level: 1, name: "ELSTER einrichten" })).toBeVisible();
  });

  test("Die Schnellsuche findet Abschnitte der Hilfe und öffnet sie in einem neuen Tab", async ({ page, context }) => {
    await gehe(page, "/");
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Befehlspalette" });
    await palette.getByRole("combobox").fill("Wie melde ich die Dauerfristverlängerung an?");
    const gruppe = palette.getByRole("group", { name: "Hilfe", exact: true });
    await expect(gruppe.getByRole("option").first()).toContainText("Dauerfristverlängerung");
    const neuerTab = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const hilfe = await neuerTab;
    await expect(hilfe).toHaveURL(/\/hilfe\/umsatzsteuer-dauerfrist\.html/);
    await expect(palette).toBeHidden();
  });
});
