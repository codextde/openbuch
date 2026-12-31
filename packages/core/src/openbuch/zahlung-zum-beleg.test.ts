import { describe, expect, it } from "vitest";
import { type BankAbgang, type BelegZurZahlung, zahlungenZuBelegen } from "./zahlung-zum-beleg.ts";

/* Die Regel „gehört diese Abbuchung zu diesem Beleg?“ als Tabelle. Alle Angaben sind erfunden, Beträge in Cent */

const BUERO = "DE02120300000000202051";
const ANDERE = "DE75512108001245126199";
const REF = "HABEN-00112233AABBCCDD";
const REF2 = "HABEN-99887766FFEEDDCC";

const ab = (id: string, teil: Partial<BankAbgang> = {}): BankAbgang => ({
  ...{ id, tag: "2026-09-17", betrag: 11_900, kontoId: "k1", name: "Büro GmbH", iban: BUERO, purpose: "Danke", endToEndId: null, bankReference: null },
  ...teil,
});
const beleg = (id: string, teil: Partial<BelegZurZahlung> = {}): BelegZurZahlung => {
  const datum = teil.datum === undefined ? "2026-09-10" : teil.datum;
  return { id, nummern: [id], name: "Büro GmbH", ibans: [BUERO], datum, ab: datum ?? "2026-09-10", betraege: [11_900], ueberweisungen: [], ...teil };
};
/** Mit OpenBuch überwiesen, vom Konto k1 am 16.09. */
const ueberwiesen = (referenz = REF, betrag = 11_900, teil: Partial<BelegZurZahlung["ueberweisungen"][number]> = {}) => ({
  ...{ referenz, betrag, kontoId: "k1", ab: "2026-09-16", gefunden: false },
  ...teil,
});
const mit = (id: string, teil: Partial<BelegZurZahlung> = {}) => beleg(id, { betraege: [], ueberweisungen: [ueberwiesen()], ...teil });
const miete = (monat: string, teil: Partial<BelegZurZahlung> = {}) =>
  beleg(`M${monat}`, { nummern: [], name: "Haus Verwaltung", ibans: [ANDERE], datum: `2026-${monat}-01`, betraege: [100_000], ...teil });
const mietabgang = (id: string, tag: string, teil: Partial<BankAbgang> = {}) =>
  ab(id, { tag, betrag: 100_000, name: "Haus Verwaltung", iban: ANDERE, purpose: "Miete", ...teil });

type Vorwissen = NonNullable<Parameters<typeof zahlungenZuBelegen>[2]>;
type Fall = [name: string, abgaenge: BankAbgang[], belege: BelegZurZahlung[], erwartet: Record<string, string>, vorwissen?: Vorwissen];

const sicher: Fall[] = [
  [
    "die Referenz der eigenen Überweisung, auch mit fremder IBAN und falschem Zweck",
    [ab("d", { endToEndId: REF, iban: ANDERE, purpose: "R-99" })],
    [mit("R-77")],
    { d: "sicher R-77" },
  ],
  ["die Referenz im Verwendungszweck", [ab("d", { purpose: `EREF: ${REF} SVWZ: Danke` })], [mit("R-77")], { d: "sicher R-77" }],
  ["Runde 2, A: mit dem GiroCode bezahlt, IBAN und Nummer passen", [ab("d", { purpose: "R-77" })], [beleg("R-77")], { d: "sicher R-77" }],
  ["die Nummer anders geschrieben", [ab("d", { purpose: "Rechnung 2026 77" })], [beleg("a", { nummern: ["RE-2026-0077"] })], { d: "sicher a" }],
  ["die erste Rate nennt die Nummer, der Betrag ist ein anderer", [ab("d", { betrag: 5_000, purpose: "R-77 Rate 1" })], [beleg("R-77")], { d: "sicher R-77" }],
  ["mit Gutschrift verrechnet", [ab("d", { betrag: 10_000, purpose: "R-77 abzgl. Gutschrift G-5" })], [beleg("R-77")], { d: "sicher R-77" }],
  [
    "zwei Rechnungen eines Tages, jede mit ihrer Nummer",
    [ab("d1", { purpose: "A-2" }), ab("d2", { purpose: "A-1" })],
    [beleg("A-1"), beleg("A-2")],
    { d1: "sicher A-2", d2: "sicher A-1" },
  ],
  [
    "zwei Rechnungen in einer Zahlung",
    [ab("d", { betrag: 16_900, purpose: "R-77, R-78" })],
    [beleg("R-77"), beleg("R-78", { betraege: [5_000] })],
    { d: "sicher R-77+R-78" },
  ],
  [
    "die Person hat Ja gesagt, obwohl nichts passt",
    [ab("d", { betrag: 1, iban: null })],
    [beleg("R-77")],
    { d: "sicher R-77" },
    { antworten: [{ abgang: "d", beleg: "R-77", gehoert: true }] },
  ],
  [
    "Runde 2, C: die Referenz von A-1 kommt zuerst und hängt nicht an A-2",
    [ab("d", { endToEndId: REF })],
    [mit("A-2", { ueberweisungen: [ueberwiesen(REF2)] }), mit("A-1")],
    { d: "sicher A-1" },
  ],
  [
    "ein Foto ohne Nummer und dieselbe Rechnung aus der E-Mail sind eine",
    [ab("d", { purpose: "R-77" })],
    [beleg("foto", { nummern: [] }), beleg("R-77")],
    { d: "sicher foto=R-77" },
  ],
];

const wahrscheinlich: Fall[] = [
  ["IBAN und Betrag, ohne Nummer im Zweck", [ab("d")], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["mit Skonto bezahlt", [ab("d", { betrag: 11_662 })], [beleg("R-77", { betraege: [11_900, 11_662] })], { d: "wahrscheinlich R-77" }],
  ["am Tag des Belegs", [ab("d", { tag: "2026-09-10" })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["mit OpenBuch überwiesen, die Bank nennt weder Referenz noch IBAN", [ab("d", { iban: null, name: "" })], [mit("R-77")], { d: "wahrscheinlich R-77" }],
  ["die Bank nennt keine IBAN, aber den Namen", [ab("d", { iban: null })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  [
    "am Beleg ist keine IBAN bekannt, Name, Nummer und Betrag passen",
    [ab("d", { purpose: "R-77" })],
    [beleg("R-77", { ibans: [] })],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "Raten ohne Nummer, als zwei Überweisungen",
    [ab("d1", { betrag: 5_000 }), ab("d2", { betrag: 6_900 })],
    [mit("foto", { nummern: [], ueberweisungen: [ueberwiesen(REF, 5_000), ueberwiesen(REF2, 6_900)] })],
    { d1: "wahrscheinlich foto", d2: "wahrscheinlich foto" },
  ],
  [
    "zwei gleiche Überweisungen ohne Nummer: Die erste Abbuchung gehört zur älteren",
    [ab("d1"), ab("d2", { tag: "2026-09-19" })],
    [
      mit("f2", { nummern: [], datum: "2026-09-12", ueberweisungen: [ueberwiesen(REF2, 11_900, { ab: "2026-09-17" })] }),
      mit("f1", { nummern: [], datum: "2026-09-10" }),
    ],
    { d1: "wahrscheinlich f1", d2: "wahrscheinlich f2" },
  ],
  [
    "mit OpenBuch überwiesen geht vor einem gleichen Beleg, der noch offen ist",
    [ab("d")],
    [beleg("f2", { nummern: [], datum: "2026-09-12" }), mit("f1", { nummern: [] })],
    { d: "wahrscheinlich f1" },
  ],
  [
    "die Miete: jede Abbuchung zu ihrem Monat",
    [mietabgang("s", "2026-09-02"), mietabgang("o", "2026-10-02")],
    [miete("09"), miete("10")],
    { s: "wahrscheinlich M09", o: "wahrscheinlich M10" },
  ],
  [
    "Runde 2, C: Miete 09 bezahlt und ungebucht; die späteren Abbuchungen sind frei",
    [mietabgang("s", "2026-09-02"), mietabgang("o", "2026-10-02"), mietabgang("n", "2026-11-02")],
    [miete("09")],
    { s: "wahrscheinlich M09" },
  ],
  [
    "Runde 2, F: zwei Überweisungen als eine Summe",
    [ab("d", { betrag: 16_900, iban: null, name: "", purpose: "SAMMLER" })],
    [mit("S-1"), mit("S-2", { ueberweisungen: [ueberwiesen(REF2, 5_000)] })],
    { d: "wahrscheinlich S-1+S-2" },
    { sammler: [{ kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-1", "S-2"] }] },
  ],
];

const nichts: Fall[] = [
  ["andere IBAN", [ab("d", { iban: ANDERE })], [beleg("R-77")], {}],
  ["andere IBAN, aber die Nummer im Zweck", [ab("d", { iban: ANDERE, purpose: "R-77" })], [beleg("R-77")], {}],
  ["anderer Betrag", [ab("d", { betrag: 11_800 })], [beleg("R-77")], {}],
  ["älter als der Beleg", [ab("d", { tag: "2026-09-09" })], [beleg("R-77")], {}],
  ["nennt die Nummer einer Rechnung, die OpenBuch nicht kennt", [ab("d", { purpose: "R-78" })], [beleg("R-77")], {}],
  ["dieselbe Nummer, aber lange vor dem Beleg", [ab("d", { tag: "2025-01-10", purpose: "R-77" })], [beleg("R-77")], {}],
  ["nennt eine andere Rechnung mit dem Wort davor", [ab("d", { purpose: "Rechnung 4712" })], [beleg("a", { nummern: ["4711"] })], {}],
  ["nennt die Referenz einer Überweisung, die zu keinem dieser Belege gehört", [ab("d", { endToEndId: REF2, purpose: "R-77" })], [beleg("R-77")], {}],
  ["mit OpenBuch überwiesen, aber von einem anderen Konto abgebucht", [ab("d", { kontoId: "k2" })], [mit("R-77")], {}],
  ["ohne IBAN und mit anderem Namen", [ab("d", { iban: null, name: "Tankstelle" })], [beleg("R-77")], {}],
  ["die Person hat Nein gesagt", [ab("d", { purpose: "R-77" })], [beleg("R-77")], {}, { antworten: [{ abgang: "d", beleg: "R-77", gehoert: false }] }],
  [
    "eine Summe, die zu zwei Dateien passt",
    [ab("d", { betrag: 16_900, iban: null, name: "" })],
    [mit("S-1")],
    {},
    {
      sammler: [
        { kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-1"] },
        { kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-3"] },
      ],
    },
  ],
];

const mehrere: Fall[] = [
  ["zwei Rechnungen eines Tages, die Abbuchung nennt keine", [ab("d")], [beleg("A-1"), beleg("A-2")], { d: "mehrdeutig A-1=A-2" }],
  ["Runde 2, C: Miete 09 und 10 offen, die Abbuchung für 09 fehlt", [mietabgang("o", "2026-10-02")], [miete("09"), miete("10")], { o: "mehrdeutig M09=M10" }],
  [
    "Runde 2, E: zwei Fotos ohne Nummer, laut Person zwei Rechnungen",
    [ab("d")],
    [beleg("f1", { nummern: [] }), beleg("f2", { nummern: [] })],
    { d: "mehrdeutig f1=f2" },
    { verschiedene: [["f2", "f1"]] },
  ],
];

const text = (z: { art: string; belege: readonly string[]; zusammen: boolean }) => `${z.art} ${z.belege.join(z.zusammen ? "+" : "=")}`;

describe("zahlungenZuBelegen", () => {
  describe.each([
    ["sicher", sicher],
    ["wahrscheinlich", wahrscheinlich],
    ["nichts", nichts],
    ["mehrdeutig", mehrere],
  ])("%s", (_, faelle) => {
    it.each(faelle)("%s", (_name, abgaenge, belege, erwartet, vorwissen) => {
      const ergebnis = zahlungenZuBelegen(abgaenge, belege, vorwissen);
      expect(Object.fromEntries([...ergebnis].map(([id, z]) => [id, text(z)]))).toEqual(erwartet);
      // Die Reihenfolge, in der die Datenbank liefert, ändert nichts daran, wohin eine Abbuchung gehört
      const umgekehrt = zahlungenZuBelegen(abgaenge.toReversed(), belege, vorwissen);
      expect([...umgekehrt].map(([id, z]) => `${id} ${text(z)}`).sort()).toEqual([...ergebnis].map(([id, z]) => `${id} ${text(z)}`).sort());
    });
  });

  it("bleibt bei 1.000 Belegen und 1.000 Abbuchungen eines Lieferanten schnell", () => {
    const n = 1_000;
    const belege = Array.from({ length: n }, (_, i) => beleg(`R-${1_000 + i}`, { betraege: [10_000 + i] }));
    const abgaenge = Array.from({ length: n }, (_, i) => ab(`d${i}`, { betrag: 10_000 + i }));
    const start = performance.now();
    expect(zahlungenZuBelegen(abgaenge, belege).size).toBe(n);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
