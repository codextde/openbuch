import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { merkeBedienung } from "../handy/sperre.ts";
import { darfSehen, merkeZugang, vergissZugang } from "./zugang.ts";

describe("Was der Scanner ohne Netz zeigt", () => {
  beforeEach(() => {
    const werte = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => werte.get(name) ?? null,
      setItem: (name: string, wert: string) => void werte.set(name, wert),
      removeItem: (name: string) => void werte.delete(name),
    });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sieht nur, wer zuletzt angemeldet war, und nach dem Abmelden niemand", () => {
    expect(darfSehen("max")).toBe(false);
    merkeZugang("max", false);
    expect([darfSehen("max"), darfSehen("erika")]).toEqual([true, false]);
    merkeZugang("erika", false);
    expect([darfSehen("max"), darfSehen("erika")]).toEqual([false, true]);
    vergissZugang();
    expect([darfSehen("max"), darfSehen("erika")]).toEqual([false, false]);
  });

  it("geht mit App-Sperre zehn Minuten nach der letzten Bedienung zu und nach dem Entsperren wieder auf", () => {
    merkeZugang("max", true);
    merkeBedienung();
    vi.advanceTimersByTime(9 * 60_000);
    expect(darfSehen("max")).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(darfSehen("max")).toBe(false);
    merkeBedienung();
    expect(darfSehen("max")).toBe(true);
  });

  it("bleibt zu, wenn der Eintrag unlesbar ist", () => {
    for (const wert of ["", "null", "max", '{"konto":"max"}']) {
      localStorage.setItem("openbuch-scanner-zugang", wert);
      expect(darfSehen("max"), wert).toBe(false);
    }
  });
});
