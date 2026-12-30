import { afterEach, describe, expect, it } from "vitest";
import { belegeVerzeichnis, datenbankAdresse, datenbankName } from "./ablage.ts";
import {
  aktuelleFirma,
  auchZentral,
  firmaAktiv,
  firmenGlobal,
  firmenPfad,
  fuerJedeFirma,
  inFirma,
  inZentrale,
  istZentrale,
  jeFirma,
  jeweilsFirma,
  setzeFirmen,
  setzeVorgabe,
} from "./kontext.ts";
import { jeDatenbank } from "./datenbank.ts";

const A = { nr: 1, kennung: "alpha", name: "Alpha GmbH", farbe: null };
const B = { nr: 2, kennung: "beta", name: "Beta UG", farbe: "#B45309" };

afterEach(() => {
  setzeFirmen(null);
  setzeVorgabe(null);
});

describe("Firma je Anfrage", () => {
  it("ändert mit nur einer Firma nichts", () => {
    expect(aktuelleFirma().nr).toBe(1);
    expect(firmenPfad()).toBe("");
    expect(istZentrale()).toBe(false);
    expect(inZentrale(() => aktuelleFirma().nr)).toBe(1);
    expect(firmenGlobal()).toBe(globalThis);
  });

  it("verlangt mit mehreren eine Wahl, statt still die erste zu nehmen", () => {
    setzeFirmen([A, B]);
    expect(() => aktuelleFirma()).toThrow("Zugriff ohne gewählte Firma");
    expect(() => firmenGlobal()).toThrow();
    expect(inFirma(B, () => [aktuelleFirma().name, firmenPfad()])).toEqual(["Beta UG", "/f/beta"]);
    expect(inFirma(B, () => inZentrale(() => [istZentrale(), firmenPfad()]))).toEqual([true, "/f/beta"]);
    expect(inZentrale(() => firmenPfad())).toBe("");
    setzeVorgabe(B);
    expect(aktuelleFirma().nr).toBe(2);
  });

  it("hält die Wahl über Wartezeiten und nebeneinander laufende Anfragen", async () => {
    setzeFirmen([A, B]);
    const lauf = async (ms: number) => {
      await new Promise((fertig) => setTimeout(fertig, ms));
      return aktuelleFirma().nr;
    };
    expect(await Promise.all([inFirma(A, () => lauf(8)), inFirma(B, () => lauf(4)), inFirma(A, () => lauf(1))])).toEqual([1, 2, 1]);
  });

  it("nennt den Namen aus dem Verzeichnis, auch in einem älteren Lauf", () => {
    setzeFirmen([A, B]);
    inFirma(B, () => {
      setzeFirmen([A, { ...B, name: "Beta GmbH", kennung: "beta-neu" }]);
      expect(aktuelleFirma().name).toBe("Beta GmbH");
      expect(firmenPfad()).toBe("/f/beta-neu");
    });
  });
});

describe("Merker je Firma", () => {
  it("trennt Map, Set und Objekt", () => {
    const namen = jeFirma(() => new Map<string, string>());
    const lauf = jeFirma(() => ({ laeuft: false }));
    namen.set("4400", "Erlöse Alpha");
    setzeFirmen([A, B]);
    inFirma(B, () => {
      expect(namen.size).toBe(0);
      namen.set("4400", "Erlöse Beta");
      lauf.laeuft = true;
    });
    inFirma(A, () => {
      expect([...namen]).toEqual([["4400", "Erlöse Alpha"]]);
      expect(lauf.laeuft).toBe(false);
    });
    expect(inFirma(B, () => [namen.get("4400"), lauf.laeuft])).toEqual(["Erlöse Beta", true]);
    expect(() => namen.get("4400")).toThrow();
  });

  it("wählt die Datenbank bei jedem Zugriff neu", () => {
    const db = jeDatenbank({ name: "haupt", lies: () => "haupt" }, (nr) => ({ name: `firma ${nr}`, lies: () => `firma ${nr}` }));
    expect(db.lies()).toBe("haupt");
    setzeFirmen([A, B]);
    expect([inFirma(A, () => db.lies()), inFirma(B, () => db.lies()), inZentrale(() => db.name)]).toEqual(["haupt", "firma 2", "firma 0"]);
    expect(() => db.lies()).toThrow();
  });
});

describe("Hintergrundläufe", () => {
  it("führt in jeder Firma aus, auch wenn eine scheitert", async () => {
    setzeFirmen([A, B]);
    const gelaufen: number[] = [];
    const fehler: number[] = [];
    await jeweilsFirma(
      (firma) => {
        if (firma.nr === 1) throw new Error("kaputt");
        gelaufen.push(aktuelleFirma().nr);
      },
      (firma) => fehler.push(firma.nr),
    );
    expect([gelaufen, fehler]).toEqual([[2], [1]]);
  });

  it("läuft in einer neuen Firma einmal an und setzt in einer archivierten aus", () => {
    const gestartet: number[] = [];
    fuerJedeFirma(({ nr }) => gestartet.push(nr));
    setzeFirmen([A, B]);
    setzeFirmen([A, B]);
    expect(gestartet).toEqual([1, 2]);
    setzeFirmen([A]);
    expect([inFirma(A, firmaAktiv), inFirma(B, firmaAktiv)]).toEqual([true, false]);
  });

  it("nimmt für Zugänge bei der ersten Firma die Zentrale dazu", async () => {
    const nummer = async () => aktuelleFirma().nr;
    expect(await auchZentral(nummer)).toEqual([1]);
    setzeFirmen([A, B]);
    expect(await inFirma(A, () => auchZentral(nummer))).toEqual([1, 0]);
    expect(await inFirma(B, () => auchZentral(nummer))).toEqual([2]);
  });
});

describe("Ablage je Firma", () => {
  const adresse = "postgres://haben:p%40ss@db:5432/haben?sslmode=require";

  it("leitet Datenbank und Verzeichnis nur aus der Nummer ab", () => {
    expect([1, 0, 7].map((nr) => datenbankName(adresse, nr))).toEqual(["haben", "haben_zentrale", "haben_firma_7"]);
    expect(datenbankAdresse(adresse, 7)).toBe("postgres://haben:p%40ss@db:5432/haben_firma_7?sslmode=require");
    expect([1, 0, 7].map((nr) => belegeVerzeichnis("/belege", nr))).toEqual(["/belege", "/belege/firmen/zentrale", "/belege/firmen/7"]);
  });

  it("lehnt einen Namen ab, den Postgres kürzen würde", () => {
    expect(() => datenbankName(`postgres://db/${"x".repeat(60)}`, 2)).toThrow("zu lang");
  });
});
