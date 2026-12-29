import { describe, expect, it } from "vitest";
import { type Blatt, drehen, einsetzenVor, type Ordnung, trennenAb, verbinden, verschieben, weglassen, zurueckholen } from "./seiten-ordnung.ts";

const blatt = (key: string): Blatt => ({ key, quelle: "beleg", seite: Number(key), drehung: 0 });
const ordnung = (...gruppen: string[]): Ordnung => ({ gruppen: gruppen.map((g) => [...g].map(blatt)), weg: [] });
const alsText = (o: Ordnung) => o.gruppen.map((g) => g.map((b) => b.key).join("")).join("|");

describe("Seiten ordnen", () => {
  it("verschiebt innerhalb einer Gruppe und über ihren Rand", () => {
    expect(alsText(verschieben(ordnung("123"), "2", -1))).toBe("213");
    expect(alsText(verschieben(ordnung("12", "34"), "3", -1))).toBe("123|4");
    expect(alsText(verschieben(ordnung("12", "34"), "2", 1))).toBe("1|234");
    // Eine leere Gruppe verschwindet, am Ende passiert nichts
    expect(alsText(verschieben(ordnung("12", "3"), "3", -1))).toBe("123");
    expect(alsText(verschieben(ordnung("12"), "2", 1))).toBe("12");
  });

  it("setzt eine gezogene Seite vor eine andere, auch in einer anderen Gruppe", () => {
    expect(alsText(einsetzenVor(ordnung("123"), "3", "1"))).toBe("312");
    expect(alsText(einsetzenVor(ordnung("12", "3"), "1", "3"))).toBe("2|13");
    expect(alsText(einsetzenVor(ordnung("12"), "1", "1"))).toBe("12");
  });

  it("trennt und verbindet Belege", () => {
    expect(alsText(trennenAb(ordnung("1234"), "3"))).toBe("12|34");
    expect(alsText(trennenAb(ordnung("12"), "1"))).toBe("12");
    expect(alsText(verbinden(ordnung("1", "2", "3"), 1))).toBe("12|3");
  });

  it("lässt Seiten weg und holt sie zurück, aber nie die letzte", () => {
    const ohne = weglassen(ordnung("1", "2"), "2");
    expect(alsText(ohne)).toBe("1");
    expect(alsText(weglassen(ohne, "1"))).toBe("1");
    expect(zurueckholen(ohne, "2")).toEqual({ ...ordnung("12") });
  });

  it("dreht im Uhrzeigersinn und beginnt nach vier Mal von vorn", () => {
    const viermal = [1, 2, 3, 4].reduce((o) => drehen(o, "1"), ordnung("1"));
    expect(viermal.gruppen[0]![0]!.drehung).toBe(0);
    expect(drehen(ordnung("1"), "1").gruppen[0]![0]!.drehung).toBe(90);
  });
});
