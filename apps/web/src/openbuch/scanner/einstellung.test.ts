import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Besitzer, frischeAuf, istAn, ohneNetz, schalteOhneNetz, workerAdresse } from "./einstellung.ts";

const wer = (konto: string, nr: number, pfad = nr === 1 ? "/f/erste" : "/f/zweite"): Besitzer => ({ konto, firma: { nr, pfad, name: `Firma ${nr}` } });

describe("„Ohne Netz scannen“ je Zugang und Firma", () => {
  beforeEach(() => {
    const werte = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => werte.get(name) ?? null,
      setItem: (name: string, wert: string) => void werte.set(name, wert),
      removeItem: (name: string) => void werte.delete(name),
    });
    vi.stubGlobal("location", new URL("http://localhost/f/erste/handy"));
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    const register = async (adresse: string) => ({ active: { scriptURL: new URL(adresse, location.href).href, state: "activated" } });
    vi.stubGlobal("navigator", { serviceWorker: { register } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gilt nur in der Firma und für den Zugang, der es einschaltet", async () => {
    await schalteOhneNetz(wer("max", 2), true);
    expect([istAn(wer("max", 2)), istAn(wer("max", 1)), istAn(wer("erika", 2))]).toEqual([true, false, false]);
  });

  it("hält den Service Worker für unterwegs bereit, bis die letzte Firma ausschaltet", async () => {
    await schalteOhneNetz(wer("max", 1), true);
    await schalteOhneNetz(wer("max", 2), true);
    await schalteOhneNetz(wer("max", 1), false);
    expect([istAn(wer("max", 2)), workerAdresse()]).toEqual([true, "/sw.js?scanner=1"]);
    await schalteOhneNetz(wer("max", 2), false);
    expect([ohneNetz(), workerAdresse()]).toEqual([[], "/sw.js"]);
  });

  it("übernimmt beim Öffnen die neue Adresse der Firma und stellt den Zugang nach vorn; ausgeschaltet bleibt aus", async () => {
    await schalteOhneNetz(wer("max", 1, ""), true);
    await schalteOhneNetz(wer("erika", 1), true);
    frischeAuf(wer("max", 1));
    expect(ohneNetz().map(({ konto, firma }) => [konto, firma.pfad])).toEqual([
      ["max", "/f/erste"],
      ["erika", "/f/erste"],
    ]);
    frischeAuf(wer("max", 2));
    expect(istAn(wer("max", 2))).toBe(false);
  });
});
