import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rueckweg, rueckwegMerken } from "./portal-rueckweg.ts";

const LINK = `/k/p${"a".repeat(43)}`;

beforeEach(() => {
  const merker = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (name: string) => merker.get(name) ?? null, setItem: (name: string, wert: string) => merker.set(name, wert) });
});
afterEach(() => vi.unstubAllGlobals());

function vonSeite(pathname: string): string | null {
  vi.stubGlobal("location", { pathname });
  rueckwegMerken();
  return rueckweg();
}

it("führt nach dem Bezahlen zur Rechnung zurück, mit mehreren Firmen in dieselbe Firma", () => {
  expect(vonSeite(LINK)).toBe(LINK);
  expect(vonSeite(`/f/muster-werkstatt${LINK}`)).toBe(`/f/muster-werkstatt${LINK}`);
});

it("nimmt keinen anderen Pfad an", () => {
  for (const pfad of ["/", "/f/muster/kontakte", `//fremd.example${LINK}`, `/f/a/b${LINK}`, `/f/${LINK}`]) expect(vonSeite(pfad), pfad).toBeNull();
});
