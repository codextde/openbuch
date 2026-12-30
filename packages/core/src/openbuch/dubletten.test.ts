import { describe, expect, it } from "vitest";
import { aehnlicherName, dubletten, dublettenVon, type DublettenKontakt, namensschluessel, schreibabstand } from "./dubletten.ts";

const kontakt = (id: string, felder: Partial<DublettenKontakt>): DublettenKontakt => ({ id, name: id, plz: "", ustId: "", ibans: [], ...felder });

describe("Dubletten unter den Kontakten", () => {
  it("vergleicht Namen ohne Rechtsform, Umlaute, Reihenfolge und Zusätze", () => {
    expect(aehnlicherName("Müller Bau GmbH", "Mueller Bau")).toBe(true);
    expect(aehnlicherName("Weber, Jonas", "Jonas Weber")).toBe(true);
    expect(aehnlicherName("Schreinerei Huber", "Schreinerei Huber Inh. Karl Huber")).toBe(true);
    expect(aehnlicherName("Rheinpixel GmbH", "Rheinpixl GmbH")).toBe(true);
    expect(aehnlicherName("Anna Berg", "Anna Burg")).toBe(true);
    expect(aehnlicherName("Praxis Süd", "Praxis Nord")).toBe(false);
    expect(aehnlicherName("ABC", "ABD")).toBe(false);
    expect(aehnlicherName("", "GmbH")).toBe(false);
  });

  it("übergeht unsichtbare Zeichen, auch mitten im Wort", () => {
    for (const name of ["Bü\u200bro GmbH", "Bü\u00adro GmbH", "\u202eBüro\ufeff GmbH", "B\u2060ü\u3164ro G\u200dmbH"])
      expect(namensschluessel(name)).toBe("buro");
  });

  it("zählt geänderte, fehlende und zusätzliche Buchstaben", () => {
    expect(schreibabstand("maier", "mayer")).toBe(1);
    expect(schreibabstand("", "abc")).toBe(3);
    expect(schreibabstand("gleich", "gleich")).toBe(0);
  });

  it("nennt je Paar alle Gründe und verlangt beim Namen dieselbe PLZ", () => {
    const liste = [
      kontakt("a", { name: "Nordlicht GmbH", plz: "20095", ustId: "DE 123456789", ibans: ["DE89 3704 0044 0532 0130 00"] }),
      kontakt("b", { name: "Nordlicht", plz: "20095", ustId: "DE123456789", ibans: ["DE89370400440532013000"] }),
      kontakt("c", { name: "Nordlicht", plz: "80331" }),
      kontakt("d", { name: "Ganz anders", plz: "80331", ibans: ["DE89370400440532013000"] }),
    ];
    expect(dubletten(liste)).toEqual([
      { a: "a", b: "b", gruende: ["ustId", "iban", "name"] },
      { a: "a", b: "d", gruende: ["iban"] },
      { a: "b", b: "d", gruende: ["iban"] },
    ]);
    expect(dublettenVon(liste[3]!, liste).map(({ b }) => b)).toEqual(["a", "b"]);
    expect(dublettenVon(liste[2]!, liste)).toEqual([]);
  });
});
