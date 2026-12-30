import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, type LaunchOptions, type Page, test } from "@playwright/test";

/**
 * Startoptionen für ein Chromium, dessen Scrollleiste Platz braucht. macOS legt sie je nach Eingabegerät über den Inhalt;
 * „Rollbalken immer einblenden“ gilt auch als Argument im Aufruf. Playwright weist Argumente ohne „-“ ab, deshalb dort ein
 * kleines Startskript.
 */
export function mitKlassischerLeiste(optionen: LaunchOptions = {}): LaunchOptions {
  const klassisch: LaunchOptions = { ...optionen, ignoreDefaultArgs: ["--hide-scrollbars"] };
  if (process.platform !== "darwin") return klassisch;
  const skript = join(mkdtempSync(join(tmpdir(), "haben-e2e-chromium-")), "chromium.sh");
  const programm = optionen.executablePath ?? chromium.executablePath();
  writeFileSync(skript, `#!/bin/sh\nexec "${programm}" -AppleShowScrollBars Always "$@"\n`, { mode: 0o755 });
  return { ...klassisch, executablePath: skript };
}

/**
 * Klassische Scrollleiste (Windows, Linux, macOS mit „Rollbalken immer anzeigen“, #1152): Playwright blendet Scrollleisten
 * sonst aus. Ein eigener Browser, weil sich das je Test nicht umstellen lässt (wie in vorschau.spec.ts); mit den
 * launchOptions der Konfiguration, damit PLAYWRIGHT_CHROMIUM_EXECUTABLE auch hier gilt.
 * Angemeldet wie die übergebene Seite.
 */
export async function mitScrollleiste(angemeldet: Page, baseURL: string | undefined, viewport: { width: number; height: number }) {
  const browser = await chromium.launch(mitKlassischerLeiste(test.info().project.use.launchOptions));
  const context = await browser.newContext({ baseURL, viewport, storageState: await angemeldet.context().storageState() });
  const seite = await context.newPage();
  return {
    seite,
    breite: (width: number, height = viewport.height) => seite.setViewportSize({ width, height }),
    /** Spalten von .editor-grid: 1 untereinander, 2 nebeneinander */
    spalten: () => seite.locator(".editor-grid").evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length),
    scrollleiste: () => seite.evaluate(() => window.innerWidth - document.documentElement.clientWidth),
    einklappen: async (zu: "einklappen" | "ausklappen") => {
      await seite
        .getByRole("navigation", { name: "Hauptnavigation" })
        .getByRole("button", { name: `Seitenleiste ${zu}` })
        .click();
      if (zu === "einklappen") await expect(seite.locator("html")).toHaveAttribute("data-nav", "collapsed");
      else await expect(seite.locator("html")).not.toHaveAttribute("data-nav", "collapsed");
    },
    schliessen: () => browser.close(),
  };
}
