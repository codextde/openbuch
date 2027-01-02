import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { schliesseFenster } from "./fenster-schliessen.ts";

describe("schliesseFenster", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const fenster = (ueberhoert: number) => {
    const f = { closed: false, close: vi.fn() };
    f.close.mockImplementation(() => {
      f.closed = f.close.mock.calls.length > ueberhoert;
    });
    return f;
  };

  it("schließt noch einmal, bis das Fenster zu ist", () => {
    const f = fenster(2);
    schliesseFenster(f);
    expect(f.closed).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(f.closed).toBe(true);
    expect(f.close).toHaveBeenCalledTimes(3);
  });

  it("gibt nach fünf Sekunden auf", () => {
    const f = fenster(Number.POSITIVE_INFINITY);
    schliesseFenster(f);
    vi.advanceTimersByTime(60_000);
    expect(f.close).toHaveBeenCalledTimes(21);
  });
});
