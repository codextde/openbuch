import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { decode, toRGBA8 } from "@pdf-lib/upng";
import { istTiff, tiffAlsPdf, tiffSeitenzahl } from "@haben/dokumente";
import { afterAll, describe, expect, it } from "vitest";
import { pdfDienst, schliesseBelegseiten } from "../pdf-dienst.ts";
import { pdfToPageImages } from "../pdf-pages.ts";
import { B, type Feld, grund, pixel, tiff } from "./test-tiff.ts";
import { alsBelegdatei } from "./tiff.ts";

/* TIFF als PDF: Jede Datei zeigt auf Weiß ein dunkles Quadrat; geprüft werden die Pixel, die der PDF-Leser der App daraus macht */

/** Das Quadrat: Spalten 8 bis 23, Zeilen 8 bis 15, also oben. So fallen vertauschte Lagen auf */
const dunkel = (x: number, y: number) => x >= 8 && x < 24 && y >= 8 && y < 16;

const bits = (text: string) => Uint8Array.from((text.replaceAll(" ", "").match(/.{1,8}/g) ?? []).map((b) => Number.parseInt(b.padEnd(8, "0"), 2)));

/** Im Quadrat, links daneben, darunter und unten rechts */
const STELLEN: [number, number][] = [
  [16, 12],
  [3, 12],
  [16, 24],
  [29, 29],
];

/** Farben einer Seite an diesen Stellen, gemessen in den Pixeln der TIFF-Datei */
async function gemalt(datei: Uint8Array, seite = 0, stellen = STELLEN) {
  const { pages } = await pdfToPageImages(await tiffAlsPdf(datei), 5, 320);
  const png = decode(Uint8Array.from(pages[seite]!).buffer);
  const rgba = new Uint8Array(toRGBA8(png)[0]!);
  const je = png.width / B;
  return stellen.map(([x, y]) => {
    const i = 4 * (Math.floor((y + 0.5) * je) * png.width + Math.floor((x + 0.5) * je));
    return [...rgba.slice(i, i + 3)];
  });
}
const SCHWARZ = [0, 0, 0];
const WEISS = [255, 255, 255];
const RICHTIG = [SCHWARZ, WEISS, WEISS, WEISS];

/*
 * Von Hand nach ITU-T T.4 und T.6: weiß 32 = 00011011, weiß 8 = 10011, schwarz 16 = 0000010111. In Gruppe 4 heißt 1 „wie die Zeile
 * darüber“, 001 „waagerecht“ und 0001 „übergehen“
 */
const WEISSE_ZEILE = "00011011";
const DUNKLE_ZEILE = "10011 0000010111 10011";
const EOL = "000000000001";
const zeilen = (vor: string, voll = false) =>
  Array.from({ length: B }, (_, y) => vor + (dunkel(16, y) ? DUNKLE_ZEILE : WEISSE_ZEILE)).map((z) => {
    const ohne = z.replaceAll(" ", "");
    return voll ? ohne.padEnd(Math.ceil(ohne.length / 8) * 8, "0") : ohne;
  });
const G4 = ["1".repeat(8), "001", "10011", "0000010111", "1", "111".repeat(7), "0001", "1", "1".repeat(15), EOL, EOL].join("");
const umgedreht = (b: Uint8Array) => b.map((n) => Number.parseInt(n.toString(2).padStart(8, "0").split("").reverse().join(""), 2));

const ein = (x: number, y: number) => (dunkel(x, y) ? 0 : 255);
const packbits = (roh: Uint8Array) =>
  Uint8Array.from(
    Array.from({ length: roh.length / 16 }, (_, i) => [
      ...(i % 2 ? [15, ...roh.slice(i * 16, i * 16 + 16)] : [128, 15, ...roh.slice(i * 16, i * 16 + 16)]),
    ]).flat(),
  );
/** LZW ohne Wörterbuch: jeder Wert als Code mit 9 Bit, rechtzeitig geleert, bevor die Codes breiter werden */
const lzw = (roh: Uint8Array) =>
  bits(
    [...roh]
      .flatMap((b, i) => [...(i % 200 === 0 ? [256] : []), b])
      .concat(257)
      .map((c) => c.toString(2).padStart(9, "0"))
      .join(""),
  );

describe("TIFF als PDF", () => {
  afterAll(() => schliesseBelegseiten());

  it.each<[string, Uint8Array]>([
    ["Fax Gruppe 4", tiff([{ felder: grund(4, 0, [1]), stuecke: [bits(G4)] }])],
    ["Fax Gruppe 4 mit dem niedrigsten Bit zuerst", tiff([{ felder: [...grund(4, 0, [1]), [266, 3, [2]]], stuecke: [umgedreht(bits(G4))] }])],
    ["Fax Gruppe 3", tiff([{ felder: grund(3, 0, [1]), stuecke: [bits(zeilen(EOL).join(""))] }])],
    ["Fax, je Zeile ganze Bytes", tiff([{ felder: grund(2, 0, [1]), stuecke: [bits(zeilen("", true).join(""))] }])],
    ["Grau, ohne Kompression", tiff([{ felder: grund(1, 1, [8]), stuecke: [pixel((x, y) => [ein(x, y)])] }])],
    ["Grau umgekehrt, Motorola", tiff([{ felder: grund(1, 0, [8]), stuecke: [pixel((x, y) => [255 - ein(x, y)])] }], false)],
    ["PackBits", tiff([{ felder: grund(32773, 1, [8]), stuecke: [packbits(pixel((x, y) => [ein(x, y)]))] }])],
    ["LZW", tiff([{ felder: grund(5, 1, [8]), stuecke: [lzw(pixel((x, y) => [ein(x, y)]))] }])],
    [
      "Deflate mit Prädiktor, in zwei Streifen",
      tiff([
        {
          felder: [...grund(8, 2, [8, 8, 8]), [317, 3, [2]], [278, 4, [16]]],
          stuecke: [0, 16].map((ab) =>
            deflateSync(pixel((x, y) => Array(3).fill(((x === 0 ? 0 : -ein(x - 1, y)) + ein(x, y)) & 255) as number[]).subarray(ab * B * 3, (ab + 16) * B * 3)),
          ),
        },
      ]),
    ],
    ["16 Bit je Wert", tiff([{ felder: grund(1, 1, [16]), stuecke: [pixel((x, y) => [7, ein(x, y)])] }])],
    ["Durchsichtig wird weiß", tiff([{ felder: [...grund(1, 2, [8, 8, 8, 8]), [338, 3, [2]]], stuecke: [pixel((x, y) => [0, 0, 0, 255 - ein(x, y)])] }])],
    [
      "Palette",
      tiff([
        {
          felder: [...grund(1, 3, [8]), [320, 3, Array.from({ length: 768 }, (_, i) => (i % 256 === 5 ? 0 : 65535))]],
          stuecke: [pixel((x, y) => [dunkel(x, y) ? 5 : 9])],
        },
      ]),
    ],
    [
      "Kacheln, die über den Rand ragen",
      tiff([
        {
          kacheln: true,
          felder: [...grund(1, 1, [8]), [322, 4, [16]], [323, 4, [48]]],
          stuecke: [0, 16].map((ab) => Uint8Array.from(Array.from({ length: 16 * 48 }, (_, i) => ein(ab + (i % 16), Math.floor(i / 16))))),
        },
      ]),
    ],
  ])("%s", async (_, datei) => {
    expect(istTiff(datei)).toBe(true);
    expect(await gemalt(datei)).toEqual(RICHTIG);
  });

  it("nimmt alle Seiten, dreht nach der Angabe des Scanners und richtet die Größe nach der Auflösung", async () => {
    const seite = (extra: Feld[]) => ({ felder: [...grund(4, 0, [1]), ...extra], stuecke: [bits(G4)] });
    const datei = tiff([
      seite([]),
      // Kleines Vorschaubild, kein Blatt
      seite([[254, 4, [1]]]),
      seite([
        [274, 3, [3]],
        [282, 5, [16]],
        [283, 5, [16]],
      ]),
    ]);
    expect(tiffSeitenzahl(datei)).toBe(2);
    // Auf dem Kopf steht das Quadrat unten, in den Zeilen 16 bis 23
    expect(
      await gemalt(datei, 1, [
        [16, 20],
        [16, 12],
      ]),
    ).toEqual([SCHWARZ, WEISS]);
    // Um 90 Grad nach rechts gedreht steht es rechts, in den Spalten 16 bis 23
    expect(
      await gemalt(tiff([seite([[274, 3, [6]]])]), 0, [
        [20, 16],
        [12, 16],
      ]),
    ).toEqual([SCHWARZ, WEISS]);
    const pdf = await tiffAlsPdf(datei);
    const angaben = await pdfDienst()
      .fuerNutzer("test")
      .angaben(createHash("sha256").update(pdf).digest("hex"), async () => Buffer.from(pdf));
    // Ohne Auflösung so breit wie A4, mit 16 Pixeln je Zoll zwei Zoll
    expect(angaben).toMatchObject({ ok: true, seiten: 2, groessen: [{ breite: expect.closeTo(595.28, 1) }, { breite: 144, hoehe: 144 }] });
  });

  it("lehnt Kaputtes und Unlesbares mit einem Satz ab", async () => {
    const gut = tiff([{ felder: grund(1, 1, [8]), stuecke: [pixel(() => [255])] }]);
    const fehler = (datei: Uint8Array) =>
      tiffAlsPdf(datei).then(
        () => "",
        (error: Error) => error.message,
      );
    expect(await fehler(gut.subarray(0, 60))).toBe("Die TIFF-Datei ist beschädigt.");
    expect(await fehler(Uint8Array.from([0x49, 0x49, 43, 0, 8, 0, 0, 0]))).toContain("BigTIFF");
    expect(await fehler(tiff([{ felder: grund(7, 2, [8, 8, 8, 8]), stuecke: [pixel(() => [0])] }]))).toContain("Farbformat");
    expect(await fehler(tiff([{ felder: grund(6, 6, [8, 8, 8]), stuecke: [pixel(() => [0])] }]))).toContain("Kompression");
    expect(await fehler(tiff([{ felder: grund(34712, 1, [8]), stuecke: [pixel(() => [0])] }]))).toContain("Kompression");
    const riesig = grund(1, 1, [8]).map((feld): Feld => (feld[0] <= 257 ? [feld[0], 4, [60_000]] : feld));
    expect(await fehler(tiff([{ felder: riesig, stuecke: [pixel(() => [255])] }]))).toContain("zu groß");
    // Ein Verzeichnis, das auf sich selbst zeigt, endet mit einem Fehler statt nie
    const kreis = Uint8Array.from(gut);
    kreis.set(gut.subarray(4, 8), kreis.length - 4);
    expect(await fehler(kreis)).toBe("Die TIFF-Datei ist beschädigt.");
  });

  it("liest jedes Feld nur einmal und zusammen nicht beliebig viele Werte: Eine kleine Datei hält sonst alles auf", async () => {
    const doppelt = tiff([{ felder: [...grund(1, 1, [8]), [258, 3, [8]]], stuecke: [pixel(() => [255])] }]);
    await expect(tiffAlsPdf(doppelt)).rejects.toThrow("Die TIFF-Datei ist beschädigt.");
    // 300 Verzeichnisse zu je 20 Feldern, und jedes Feld zeigt auf dieselben 100.000 Bytes: zusammen 600 Millionen Werte
    const [seiten, laenge, felder] = [300, 100_000, 20];
    const verzeichnis = 2 + felder * 12 + 4;
    const datei = new DataView(new ArrayBuffer(8 + laenge + seiten * verzeichnis));
    datei.setUint32(0, 0x49492a00);
    datei.setUint32(4, 8 + laenge, true);
    for (const seite of Array.from({ length: seiten }, (_, i) => i)) {
      const ab = 8 + laenge + seite * verzeichnis;
      datei.setUint16(ab, felder, true);
      for (const [i, tag] of [256, 257, 258, 259, 262, 266, 273, 274, 277, 278, 279, 282, 283, 284, 292, 296, 317, 320, 322, 323].entries()) {
        const feld = ab + 2 + i * 12;
        datei.setUint16(feld, tag, true);
        datei.setUint16(feld + 2, 1, true);
        datei.setUint32(feld + 4, laenge, true);
        datei.setUint32(feld + 8, 8, true);
      }
      datei.setUint32(ab + verzeichnis - 4, seite === seiten - 1 ? 0 : ab + verzeichnis, true);
    }
    await expect(tiffAlsPdf(new Uint8Array(datei.buffer))).rejects.toThrow("zu groß");
  });

  it("zählt die Seiten im eigenen Prozess, nicht in der App", async () => {
    const seite = { felder: grund(4, 0, [1]), stuecke: [bits(G4)] };
    const { original, filename } = await alsBelegdatei({ bytes: tiff([seite, seite]), filename: "Fax.tif" });
    expect(filename).toBe("Fax.pdf");
    expect(original).toMatchObject({ filename: "Fax.tif", seiten: 2 });
  });

  it("ergibt aus derselben Datei dasselbe PDF", async () => {
    const datei = tiff([{ felder: grund(4, 0, [1]), stuecke: [bits(G4)] }]);
    expect(await tiffAlsPdf(datei)).toEqual(await tiffAlsPdf(datei));
  });
});
