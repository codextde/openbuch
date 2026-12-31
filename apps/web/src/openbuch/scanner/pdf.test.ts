import { describe, expect, it } from "vitest";
import { alsBits, packen, schreibePdf } from "./pdf.ts";

/** Ein Schwarz-Weiß-Blatt in A4: oben links ein schwarzes Quadrat */
async function bitmap(breite = 1654, hoehe = 2339) {
  const schwarz = new Uint8Array(breite * hoehe);
  for (let y = 0; y < 400; y++) schwarz.fill(1, y * breite, y * breite + 400);
  return { art: "bitmap" as const, breite, hoehe, bytes: await packen(alsBits(schwarz, { breite, hoehe })) };
}

describe("PDF aus Seiten", () => {
  it("setzt jede Stelle der Tabelle genau auf ihr Objekt", async () => {
    const pdf = schreibePdf([await bitmap()], new Date("2026-05-04T10:00:00Z"));
    const text = Buffer.from(pdf).toString("latin1");
    const tabelle = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)![1]);
    expect(text.slice(tabelle, tabelle + 4)).toBe("xref");
    const stellen = [...text.slice(tabelle).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(stellen).toHaveLength(6);
    for (const [i, stelle] of stellen.entries()) expect(text.slice(stelle).startsWith(`${i + 1} 0 obj\n`)).toBe(true);
    expect(text).toContain("/CreationDate (D:20260504100000Z)");
    expect(text).toContain("/MediaBox [0 0 595.28 841.89]");
  });
});
