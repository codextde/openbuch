import { describe, expect, it } from "vitest";
import { sucheInSeiten } from "./suche.ts";
import { seiteAusTsv } from "./tsv.ts";

const KOPF = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
const SEITE = "1\t1\t0\t0\t0\t0\t0\t0\t2481\t3509\t-1\t";
const wort = (zeile: number, nr: number, x: number, text: string, sicherheit = 96) =>
  `5\t1\t1\t1\t${zeile}\t${nr}\t${x}\t${100 * zeile}\t90\t30\t${sicherheit}\t${text}`;
const tabelle = (...zeilen: string[]) => [KOPF, SEITE, ...zeilen, ""].join("\n");

describe("Tabelle von Tesseract", () => {
  it("wird eine Seite mit Zeilen und Wörtern samt Lage", () => {
    const seite = seiteAusTsv(tabelle("4\t1\t1\t1\t1\t0\t0\t100\t500\t30\t-1\t", wort(1, 1, 10, "Rechnung"), wort(1, 2, 110, "RE-7"), wort(2, 1, 10, "Kiel")));
    expect(seite).toEqual({
      width: 2481,
      height: 3509,
      truncated: false,
      lines: [
        {
          rotation: 0,
          words: [
            { text: "Rechnung", x: 10, y: 100, width: 90, height: 30 },
            { text: "RE-7", x: 110, y: 100, width: 90, height: 30 },
          ],
        },
        { rotation: 0, words: [{ text: "Kiel", x: 10, y: 200, width: 90, height: 30 }] },
      ],
    });
  });

  it("lässt Leeres und unsichere Einzelzeichen weg, unsichere Wörter bleiben", () => {
    const seite = seiteAusTsv(
      tabelle(wort(1, 1, 10, " ", 95), wort(1, 2, 20, "|", 5), wort(1, 3, 30, "USt.", 0), wort(1, 4, 40, "3", 92), wort(1, 5, 50, "a\u0000b\u0007")),
    );
    expect(seite.lines.flatMap((zeile) => zeile.words.map((w) => w.text))).toEqual(["USt.", "3", "ab"]);
  });

  it("hält die Wörter einer schiefen Zeile zusammen, auch Striche und Wörter ohne Unterlänge", () => {
    const zeile = (nr: number, x: number, y: number, hoehe: number, text: string) => `5\t1\t1\t1\t1\t${nr}\t${x}\t${y}\t100\t${hoehe}\t95\t${text}`;
    const seite = seiteAusTsv(tabelle(zeile(1, 0, 100, 30, "14."), zeile(2, 200, 116, 4, "—"), zeile(3, 400, 108, 30, "2026")));
    expect(seite.lines[0]!.words.map(({ y, height }) => ({ y, height }))).toEqual([
      { y: 100, height: 30 },
      { y: 104, height: 30 },
      { y: 108, height: 30 },
    ]);
  });

  it("legt die Kästen auch auf einer Seite richtig, die auf der Seite oder auf dem Kopf liegt", () => {
    const zeile = (nr: number, x: number, y: number, breite: number, hoehe: number, text: string) =>
      `5\t1\t1\t1\t1\t${nr}\t${x}\t${y}\t${breite}\t${hoehe}\t95\t${text}`;
    const abwaerts = seiteAusTsv(tabelle(zeile(1, 100, 10, 30, 90, "14."), zeile(2, 116, 200, 4, 20, "—"), zeile(3, 100, 300, 30, 120, "2026")));
    expect(abwaerts.lines).toEqual([
      {
        rotation: 90,
        words: [
          { text: "14.", x: 101, y: 10, width: 30, height: 90 },
          { text: "—", x: 101, y: 200, width: 30, height: 20 },
          { text: "2026", x: 101, y: 300, width: 30, height: 120 },
        ],
      },
    ]);
    const aufwaerts = seiteAusTsv(tabelle(zeile(1, 100, 900, 30, 90, "Rechnung"), zeile(2, 100, 700, 30, 120, "RE-7")));
    expect(aufwaerts.lines.map((z) => [z.rotation, z.words.map((w) => w.y)])).toEqual([[270, [900, 700]]]);
    const kopf = seiteAusTsv(tabelle(wort(1, 1, 900, "Rechnung"), wort(1, 2, 700, "RE-7")));
    expect(kopf.lines.map((z) => [z.rotation, z.words.map((w) => w.x)])).toEqual([[180, [900, 700]]]);
  });

  it("hält eine kaputte oder leere Antwort aus", () => {
    expect(seiteAusTsv("").lines).toEqual([]);
    expect(seiteAusTsv("<html>\n5\tx\ty").lines).toEqual([]);
  });
});

describe("Suche in erkannten Seiten", () => {
  const inhalt = seiteAusTsv(tabelle(wort(1, 1, 10, "Regal"), wort(1, 2, 110, "aus"), wort(1, 3, 210, "Eiche"), wort(2, 1, 10, "Regalbrett")));

  it("findet Text über mehrere Wörter, ohne auf Groß und Klein zu achten, mit einem Kasten je Wort", () => {
    expect(sucheInSeiten([{ seite: 3, inhalt }], "regal  AUS").hits).toEqual([
      {
        page: 3,
        boxes: [
          { x: 10, y: 100, width: 90, height: 30 },
          { x: 110, y: 100, width: 90, height: 30 },
        ],
      },
    ]);
  });

  it("umrandet bei einem Teil des Worts nur den Teil, und Sonderzeichen sind Text", () => {
    const [, zweiter] = sucheInSeiten([{ seite: 1, inhalt }], "regal").hits;
    expect(zweiter?.boxes).toEqual([{ x: 10, y: 200, width: 45, height: 30 }]);
    expect(sucheInSeiten([{ seite: 1, inhalt }], ".*").hits).toEqual([]);
    expect(sucheInSeiten([{ seite: 1, inhalt }], "e(").hits).toEqual([]);
  });
});
