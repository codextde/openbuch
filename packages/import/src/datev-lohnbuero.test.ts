import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  type Foerderung,
  FOERDERUNGEN,
  foerderungKonto,
  LOHNBUERO_KONTEN,
  lohnbueroPosting,
  lohnbueroStorno,
  type LohnbueroZeile,
  type PostingLine,
} from "@haben/core";
import { describe, expect, it } from "vitest";
import { datevAutomatik } from "./datev-automatikkonten.ts";
import { buildDatevBuchungsstapel, DATEV_AUTOMATIC_ACCOUNTS, type DatevExportEntry } from "./datev-export.ts";
import { datevSteuerstapel } from "./datev-export-steuer.ts";
import { datevZeilen } from "./datev-steuer.ts";
import { parseDatevBuchungsstapel } from "./datev.ts";

/* Lohnbuchung aus dem Lohnbüro im Buchungsstapel: Die Konten der Sachbezüge rechnen in DATEV selbst Umsatzsteuer. Alle Beträge sind erfunden. */

const ZEILEN: LohnbueroZeile[] = [
  { art: "gehaelter", betrag: 4_500_00 },
  { art: "sozial", betrag: 864_00 },
  { art: "lohnsteuer", betrag: 612_00 },
  { art: "sozialversicherung", betrag: 1_718_00 },
  { art: "sachbezugKfz", betrag: 580_00 },
  { art: "sachbezugWaren19", betrag: 119_00 },
  { art: "sachbezugWaren7", betrag: 107_00 },
  { art: "sachbezugSonstige19", betrag: 50_00, ustBrutto: 200_00 },
  { art: "sachbezugFrei", betrag: 50_00 },
  { art: "netto", betrag: 2_128_00 },
];

const buchung = (lines: PostingLine[], reversesId: string | null = null): DatevExportEntry => ({
  date: "2026-11-30",
  description: "Lohn November 2026",
  voucher: "",
  locked: false,
  reversesId,
  lines,
});

function salden(entries: DatevExportEntry[], kontenrahmen: "SKR03" | "SKR04") {
  const header = { beraterNr: "29098", mandantNr: "55003", fiscalYearStart: "2026-01-01", dateFrom: "2026-01-01", dateTo: "2026-12-31" };
  const { bytes } = buildDatevBuchungsstapel({ ...header, description: "Lohn", kontenrahmen, createdAt: new Date("2026-12-01T12:00:00Z") }, entries);
  const summen: Record<string, number> = {};
  for (const b of parseDatevBuchungsstapel(bytes).bookings) {
    for (const z of datevZeilen(b, kontenrahmen).zeilen) summen[z.account] = (summen[z.account] ?? 0) + z.saldo;
  }
  return Object.fromEntries(Object.entries(summen).filter(([, saldo]) => saldo !== 0));
}

describe.each(["SKR03", "SKR04"] as const)("DATEV-Export der Lohnbuchung %s", (kr) => {
  it("rechnet die Umsatzsteuer der Sachbezüge nicht ein zweites Mal heraus", () => {
    const lines = lohnbueroPosting(ZEILEN, kr);
    const journal: Record<string, number> = {};
    for (const l of lines) journal[l.account] = (journal[l.account] ?? 0) + l.debit - l.credit;
    const einfach = buchung(lines);
    // Beide Wege des Exports: Steuer in eigenen Zeilen und mit Steuerschlüsseln
    for (const entries of [[einfach], datevSteuerstapel([einfach], kr).entries]) expect(salden(entries, kr)).toEqual(journal);
    expect(salden([einfach, buchung(lohnbueroStorno(lines), "original")], kr)).toEqual({});
  });

  it("kennt jedes Automatikkonto, auf das eine Kategorie, Förderung oder Lohnzeile bucht", () => {
    const konten = [
      ...EXPENSE_CATEGORY_KEYS.map((k) => EXPENSE_CATEGORIES[k][kr]),
      ...(Object.keys(FOERDERUNGEN) as Foerderung[]).map((f) => foerderungKonto(kr, f)),
      ...Object.values(LOHNBUERO_KONTEN[kr]),
    ];
    expect(konten.filter((k) => datevAutomatik(kr, k) !== null && !DATEV_AUTOMATIC_ACCOUNTS[kr].has(k))).toEqual([]);
  });
});
