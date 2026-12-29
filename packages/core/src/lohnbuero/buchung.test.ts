import { describe, expect, it } from "vitest";
import { ACCOUNTS } from "../kontenplan.ts";
import { kennzahlenAusJournal } from "../journal-kennzahlen.ts";
import type { JournalZeile } from "../journal-kennzahlen.ts";
import { lohnbueroPosting, lohnbueroProbleme, lohnbueroStorno, lohnbueroSummen, type LohnbueroFirma, type LohnbueroZeile } from "./buchung.ts";

const gmbh: LohnbueroFirma = { kontenrahmen: "SKR04", rechtsform: "gmbh", kleinunternehmer: false };
const einzel: LohnbueroFirma = { ...gmbh, rechtsform: "einzelunternehmen" };

/** Buchungsbeleg eines Lohnbüros: ein Gehalt von 3.500 € mit Firmenwagen (Listenpreis 40.000 €, 1 % und 0,03 % für 15 km) */
const beleg: LohnbueroZeile[] = [
  { art: "gehaelter", betrag: 408_000 },
  { art: "sozial", betrag: 86_400, text: "Techniker Krankenkasse" },
  { art: "lohnsteuer", betrag: 61_200 },
  { art: "sozialversicherung", betrag: 171_800, text: "Techniker Krankenkasse" },
  { art: "sachbezugKfz", betrag: 58_000 },
  { art: "netto", betrag: 203_400 },
];

const journal = (zeilen: LohnbueroZeile[], kr: "SKR03" | "SKR04" = "SKR04") =>
  lohnbueroPosting(zeilen, kr).map((z) => ({ ...z, basis: z.basis ?? null })) as JournalZeile[];

describe("Lohnbuchung aus dem Lohnbüro", () => {
  it("zählt Soll und Haben und nennt die fehlende Seite", () => {
    expect(lohnbueroSummen(beleg)).toEqual({ soll: 494_400, haben: 494_400, differenz: 0 });
    expect(lohnbueroProbleme(beleg, gmbh)).toEqual([]);
    const ohneNetto = lohnbueroProbleme(beleg.slice(0, -1), gmbh);
    expect(ohneNetto).toHaveLength(1);
    expect(ohneNetto[0]!.text).toMatch(/^Unter „Zu zahlen und einbehalten“ fehlen 2\.034,00/);
  });

  it.each(["SKR03", "SKR04"] as const)("bucht den Firmenwagen mit 19 % aus dem Bruttowert (%s)", (kr) => {
    const zeilen = lohnbueroPosting(beleg, kr);
    const konto = (account: string) => zeilen.find((z) => z.account === account);
    expect(konto(kr === "SKR03" ? "8611" : "4947")).toMatchObject({ credit: 48_739, taxCode: "USt19" });
    expect(konto(ACCOUNTS[kr].ust[1900])).toMatchObject({ credit: 9_261 });
    expect(zeilen.reduce((s, z) => s + z.debit - z.credit, 0)).toBe(0);
    expect(kennzahlenAusJournal(kr, "soll", [journal(beleg, kr)])).toMatchObject({ kz81: 48_739, tax81: 9_261 });
    // Bei Ist-Versteuerung entsteht die Steuer aus dem Tausch gegen Arbeitsleistung ebenso im Monat der Nutzung
    expect(kennzahlenAusJournal(kr, "ist", [journal(beleg, kr)])).toMatchObject({ kz81: 48_739, tax81: 9_261 });
  });

  it("rechnet bei einem Elektrofahrzeug die Umsatzsteuer vom vollen Listenpreis", () => {
    const zeilen: LohnbueroZeile[] = [
      { art: "gehaelter", betrag: 10_000 },
      { art: "sachbezugKfz", betrag: 10_000, ustBrutto: 40_000 },
    ];
    expect(kennzahlenAusJournal("SKR04", "soll", [journal(zeilen)])).toMatchObject({ kz81: 33_613, tax81: 6_387 });
    expect(journal(zeilen).find((z) => z.account === "4947")).toMatchObject({ credit: 3_613, basis: 33_613 });
  });

  it("bucht die Umsatzsteuer eines lohnsteuerfreien Dienstrads ohne Sachbezug", () => {
    const zeilen: LohnbueroZeile[] = [
      { art: "gehaelter", betrag: 1_000 },
      { art: "netto", betrag: 1_000 },
      { art: "sachbezugSonstige19", betrag: 0, ustBrutto: 4_000 },
    ];
    expect(lohnbueroProbleme(zeilen, gmbh)).toEqual([]);
    expect(kennzahlenAusJournal("SKR04", "soll", [journal(zeilen)])).toMatchObject({ kz81: 3_361, tax81: 639 });
    expect(journal(zeilen).reduce((s, z) => s + z.debit - z.credit, 0)).toBe(0);
  });

  it("hebt sich mit der Gegenbuchung auch in der Voranmeldung auf", () => {
    const zeilen: LohnbueroZeile[] = [
      { art: "gehaelter", betrag: 10_000 },
      { art: "sachbezugKfz", betrag: 10_000, ustBrutto: 40_000 },
    ];
    expect(kennzahlenAusJournal("SKR04", "soll", [journal(zeilen), lohnbueroStorno(journal(zeilen))])).toMatchObject({ kz81: 0, tax81: 0 });
  });

  it("fasst gleiche Konten zusammen, trennt aber nach Kostenstelle", () => {
    const zeilen = lohnbueroPosting(
      [
        { art: "gehaelter", betrag: 300_000, kost1: "Werkstatt" },
        { art: "gehaelter", betrag: 200_000, kost1: "Büro" },
        { art: "sozialversicherung", betrag: 60_000, text: "AOK" },
        { art: "sozialversicherung", betrag: 40_000, text: "Barmer" },
        { art: "netto", betrag: 400_000 },
      ],
      "SKR03",
    );
    expect(zeilen.map((z) => [z.account, z.kost1, z.debit, z.credit])).toEqual([
      ["4120", "Werkstatt", 300_000, 0],
      ["4120", "Büro", 200_000, 0],
      ["1742", null, 0, 100_000],
      ["1740", null, 0, 400_000],
    ]);
  });

  it("dreht bei Minus die Seite, etwa eine Überzahlung aus dem Vormonat", () => {
    const zeilen = lohnbueroPosting(
      [
        { art: "gehaelter", betrag: -20_000 },
        { art: "vorschuss", betrag: -20_000 },
      ],
      "SKR04",
    );
    expect(zeilen.map((z) => [z.account, z.debit, z.credit])).toEqual([
      ["1340", 20_000, 0],
      ["6020", 0, 20_000],
    ]);
  });

  it("lehnt Beträge ab, die das Journal nicht fasst", () => {
    const beide = (betrag: number): LohnbueroZeile[] => [
      { art: "gehaelter", betrag },
      { art: "netto", betrag },
    ];
    expect(lohnbueroProbleme(beide(20_000_000_00), gmbh)).toEqual([]);
    expect(lohnbueroProbleme(beide(20_000_000_01), gmbh)).toMatchObject([
      { zeile: 0, feld: "betrag", text: "Höchstens 20.000.000 €." },
      { zeile: 1, feld: "betrag" },
    ]);
    // Zwei Zeilen desselben Kontos stehen im Journal als eine
    expect(lohnbueroProbleme([...beide(15_000_000_00), ...beide(15_000_000_00)], gmbh)).toEqual([{ text: expect.stringContaining("höchstens 20.000.000") }]);
  });

  it("hält bei Kleinunternehmern fest, welcher Sachbezug ein Umsatz ist", () => {
    const klein = { ...einzel, kleinunternehmer: true };
    const zeilen: LohnbueroZeile[] = [
      { art: "gehaelter", betrag: 63_000 },
      { art: "sachbezugKleinunternehmer", betrag: 58_000 },
      { art: "sachbezugFrei", betrag: 5_000 },
    ];
    expect(lohnbueroProbleme(zeilen, klein)).toEqual([]);
    expect(lohnbueroPosting(zeilen, "SKR04").filter((z) => z.account === "4949")).toMatchObject([
      { credit: 58_000, taxCode: "KU" },
      { credit: 5_000, taxCode: null },
    ]);
    expect(kennzahlenAusJournal("SKR04", "ist", [journal(zeilen)])).toMatchObject({ kz81: 0, tax81: 0 });
    expect(lohnbueroProbleme(zeilen, einzel)).toMatchObject([{ zeile: 1, feld: "art" }]);
  });

  it("lehnt Arten ab, die es in der Firma nicht gibt", () => {
    const texte = (zeilen: LohnbueroZeile[], firma: LohnbueroFirma) => lohnbueroProbleme(zeilen, firma).map((p) => p.text);
    expect(
      texte(
        [
          { art: "ggf", betrag: 1 },
          { art: "netto", betrag: 1 },
        ],
        einzel,
      ),
    ).toEqual(["Gehalt beteiligter Geschäftsführer gibt es nur in GmbH und UG."]);
    expect(
      texte(
        [
          { art: "ehegatte", betrag: 1 },
          { art: "netto", betrag: 1 },
        ],
        gmbh,
      ),
    ).toEqual(["Gehalt des Ehegatten gibt es nur im Einzelunternehmen."]);
    expect(
      texte(
        [
          { art: "gehaelter", betrag: 1 },
          { art: "sachbezugKfz", betrag: 1 },
        ],
        { ...einzel, kleinunternehmer: true },
      )[0],
    ).toContain("Kleinunternehmer");
    expect(texte([], gmbh)).toEqual(["Trage mindestens eine Zeile mit Betrag ein."]);
    expect(texte([{ art: "netto", betrag: 0 }], gmbh)).toEqual(["Trage einen Betrag ein."]);
  });
});
