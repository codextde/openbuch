import type { TseSignatur } from "@haben/core";
import { describe, expect, it } from "vitest";
import { aufKurve, KURVEN, mal, potenz } from "./kurven.ts";
import { pruefeSignatur, tseSeriennummer } from "./pruefen.ts";

/** Amtliches Beispiel: DSFinV-K 2.4, Anhang I, Seiten 123 und 124 */
const AMTLICH: TseSignatur = {
  kasse: "AMA-2642",
  vorgangsdaten: "Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar",
  transaktion: 13,
  zaehler: 44131,
  start: "2019-11-22T11:29:48.000Z",
  ende: "2019-11-22T11:29:49.000Z",
  algorithmus: "ecdsa-plain-SHA384",
  zeitformat: "unixTime",
  signatur: "K8zsZ6NjsBzo/Yd3Hba84aH3oT+c4Og5VcfJ7s6Dxz7UmAwtcKmzW16OkS/lm8pDE/37JHoRlYofUTLNF+9bY5Jv7C2P4nuEaHwlVarbiJs3bYlgQmIXQDZnf+8FhfBm",
  schluessel:
    "BBXNYQErM4d9sk9Iy+0T6A4sdTocijml5X78Gq/At2uXTcs/3bZNNpyuHd+dpmY59yLh0xZcr9osHhkDAxsQumgjmtb3d9GIVnTaPCslEki84P1iHPiHKHfcszeQajPk3A==",
};

describe("Signatur einer TSE prüfen", () => {
  it("bestätigt das amtliche Beispiel", () => {
    expect(pruefeSignatur(AMTLICH)).toBe("gueltig");
  });

  it.each([
    ["ein Cent mehr", { vorgangsdaten: "Beleg^4.06_3.00_0.00_0.00_0.00^7.06:Bar" }],
    ["andere Zahlart", { vorgangsdaten: "Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Unbar" }],
    ["andere Kasse", { kasse: "AMA-2643" }],
    ["andere Transaktion", { transaktion: 14 }],
    ["anderer Zähler", { zaehler: 44132 }],
    ["eine Sekunde später", { ende: "2019-11-22T11:29:50.000Z" }],
    ["anderes Verfahren", { algorithmus: "ecdsa-plain-SHA512" }],
    ["veränderte Signatur", { signatur: AMTLICH.signatur.replace("K8zs", "K8zt") }],
    ["gekürzte Signatur", { signatur: AMTLICH.signatur.slice(0, 64) }],
  ])("erkennt eine Änderung: %s", (_name, aenderung) => {
    expect(pruefeSignatur({ ...AMTLICH, ...aenderung })).toBe("ungueltig");
  });

  it("sagt, wenn es nichts prüfen kann", () => {
    expect(pruefeSignatur({ ...AMTLICH, zeitformat: "utcTime" })).toBe("nicht_pruefbar");
    expect(pruefeSignatur({ ...AMTLICH, algorithmus: "rsa" })).toBe("nicht_pruefbar");
    expect(pruefeSignatur({ ...AMTLICH, schluessel: "BBXN" })).toBe("nicht_pruefbar");
  });

  it("leitet die Seriennummer aus dem Schlüssel ab", () => {
    expect(tseSeriennummer(AMTLICH.schluessel)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe.each(KURVEN)("Kurve $name", (kurve) => {
  // Ein Tippfehler in einer der Zahlen würde mindestens eine dieser Eigenschaften brechen
  it("hat eine prime Ordnung, und der Basispunkt liegt darauf", () => {
    expect(potenz(2n, kurve.p - 1n, kurve.p)).toBe(1n);
    expect(potenz(2n, kurve.n - 1n, kurve.n)).toBe(1n);
    expect(aufKurve(kurve, kurve.g)).toBe(true);
    expect(mal(kurve, kurve.g, kurve.n)).toBeNull();
  });
});
