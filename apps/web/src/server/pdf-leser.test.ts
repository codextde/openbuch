import { afterEach, expect, it, vi } from "vitest";
import { aktuelleFirma, HAUPTFIRMA, inFirma, setzeFirmen } from "./firmen/kontext.ts";
import { pdfLeser, schliessePdfLeser } from "./pdf-leser.ts";

vi.mock("./env.ts", () => ({ env: () => ({}) }));
afterEach(() => {
  vi.restoreAllMocks();
  schliessePdfLeser();
  setzeFirmen(null);
});

it("lädt eine wartende Datei in der Firma, die sie bestellt hat, nicht in der des Auftrags davor", async () => {
  const zweite = { nr: 2, kennung: "zweite", name: "Zweite", farbe: null };
  setzeFirmen([HAUPTFIRMA, zweite]);
  const { leser } = pdfLeser();
  const geladen: [string, number][] = [];
  const quelle = (key: string) => ({
    key,
    load: async () => {
      geladen.push([key, aktuelleFirma().nr]);
      return new TextEncoder().encode("kein PDF");
    },
  });
  await Promise.allSettled([
    inFirma(HAUPTFIRMA, () => leser.info(quelle("a"))),
    inFirma(zweite, () => leser.pageImage(quelle("b"), 1, 100)),
    inFirma(HAUPTFIRMA, () => leser.pageText(quelle("c"), 1)),
    inFirma(zweite, () => leser.search(quelle("d"), "Wort")),
    inFirma(zweite, () => leser.pageCount(quelle("e"))),
  ]);
  expect(geladen).toEqual([
    ["a", 1],
    ["b", 2],
    ["c", 1],
    ["d", 2],
    ["e", 2],
  ]);
});

it.each(["timeout", "closed"])("ordnet einen Abbruch aus einem anderen Server-Bundle als %s ein", async (code) => {
  const { ende } = pdfLeser();
  vi.resetModules();
  const { mitPdf } = await import("./pdf-leser.ts");
  if (code === "timeout") vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
  else ende.abort();
  const auftrag = mitPdf(new Uint8Array([1]), 30_000, (leser, quelle, signal) => leser.pageCount(quelle, { signal }));
  await expect(auftrag).rejects.toMatchObject({ code });
});
