import { createIsomorphicFn } from "@tanstack/react-start";
import { firmenPfad as pfadDerAnfrage } from "../../server/firmen/kontext.ts";

/*
 * Mit mehreren Firmen beginnt jede Adresse einer Firma mit /f/<kennung>. Router und Server Functions setzen den Anfang selbst,
 * Adressen unter /api im Quelltext bekommen ihn beim Bauen (openbuch/vite-firmenpfad.ts). Ein Tab bleibt so immer in seiner
 * Firma, auch wenn daneben eine andere offen ist.
 */

/** „/f/muster“ aus dem Pfad einer Seite, sonst leer */
export const pfadAus = (pathname: string): string => /^\/f\/[a-z0-9-]+(?=\/|$)/.exec(pathname)?.[0] ?? "";

/** Im Browser gilt für die ganze Lebensdauer der Seite, womit sie geladen wurde: Firmen wechseln lädt neu */
export const firmenPfad = createIsomorphicFn()
  .server(() => pfadDerAnfrage())
  .client(() => pfadAus(window.location.pathname));

export const mitFirmenpfad = (adresse: string): string => firmenPfad() + adresse;

/** Für Server Functions: Sie rufen „/_serverFn/…“ ohne Firma auf, weil die Kennung beim Bauen nicht feststeht */
export const firmenFetch =
  (abruf: typeof globalThis.fetch) =>
  (ziel: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    abruf(typeof ziel === "string" && ziel.startsWith("/_serverFn/") ? mitFirmenpfad(ziel) : ziel, init);

/** Startseite über alle Firmen; gehört zu keiner und steht deshalb nie hinter dem Anfang einer Firma */
export const ALLE_FIRMEN = "/firmen";

export const TEILEN_OHNE_FIRMA =
  "Der Beleg ist noch nicht abgelegt, denn du hast mehrere Firmen. Öffne die richtige und installiere sie über das Menü des Browsers als eigene App. Im Teilen-Menü steht danach ihr Name.";
