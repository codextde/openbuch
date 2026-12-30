import { describe, expect, it } from "vitest";
import { parseDatevBuchungsstapel } from "./datev.ts";
import { buildDatevBuchungsstapel, DATEV_COLUMNS, type DatevExportEntry } from "./datev-export.ts";

const GUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const header = {
  beraterNr: "29098",
  mandantNr: "55003",
  fiscalYearStart: "2026-01-01",
  dateFrom: "2026-03-01",
  dateTo: "2026-03-31",
  description: "OpenBuch 2026-03",
  kontenrahmen: "SKR03" as const,
  createdAt: new Date("2026-04-01T08:00:00Z"),
};
const rechnung: DatevExportEntry = {
  date: "2026-03-31",
  description: "Rechnung RE-1",
  voucher: "RE-1",
  locked: true,
  lines: [
    { account: "10001", debit: 11900, credit: 0 },
    { account: "8400", debit: 0, credit: 10000 },
    { account: "1776", debit: 0, credit: 1900 },
  ],
  zusatz: { belegGuid: GUID, leistungsdatum: "2026-02-28", ustId: "at u12345678", buchungstext: "Wartung Februar" },
};
const zeilen = (bytes: Uint8Array) =>
  new TextDecoder("windows-1252")
    .decode(bytes)
    .trim()
    .split("\r\n")
    .map((zeile) => zeile.split(";"));
const feld = (zeile: string[], name: (typeof DATEV_COLUMNS)[number]) => zeile[DATEV_COLUMNS.indexOf(name)];

describe("Zusatzangaben im Buchungsstapel", () => {
  it("füllt Beleglink, USt-IdNr., Leistungsdatum und Steuerperiode", () => {
    const { bytes } = buildDatevBuchungsstapel(header, [rechnung]);
    const [, , erste] = zeilen(bytes);
    expect(feld(erste!, "Beleglink")).toBe(`"BEDI ""${GUID.toUpperCase()}"""`);
    expect(feld(erste!, "EU-Mitgliedstaat u. UStID (Bestimmung)")).toBe('"ATU12345678"');
    expect(feld(erste!, "Leistungsdatum")).toBe("28022026");
    expect(feld(erste!, "Datum Zuord. Steuerperiode")).toBe("31032026");
    expect(feld(erste!, "Buchungstext")).toBe('"Wartung Februar"');
    expect(parseDatevBuchungsstapel(bytes).bookings).toHaveLength(2);
  });

  it("nennt bei Steuer des Ziellands Land und Satz, Griechenland als EL", () => {
    const lines = [
      { account: "10001", debit: 12400, credit: 0 },
      { account: "8320", debit: 0, credit: 10000 },
      { account: "1767", debit: 0, credit: 2400 },
    ];
    const { bytes } = buildDatevBuchungsstapel(header, [{ ...rechnung, lines, zusatz: { euLand: "GR", euSatz: 2400 } }]);
    const [, , erloes, steuer] = zeilen(bytes);
    for (const zeile of [erloes!, steuer!]) {
      expect(feld(zeile, "EU-Mitgliedstaat u. UStID (Bestimmung)")).toBe('"EL"');
      expect(feld(zeile, "EU-Steuersatz (Bestimmung)")).toBe("24,00");
      expect(feld(zeile, "BU-Schlüssel")).toBe("");
    }
  });

  it("lässt das Leistungsdatum im zweiten Halbjahr 2020 weg, weil DATEV die Schlüssel dort mit 16 % rechnet", () => {
    const { bytes } = buildDatevBuchungsstapel(header, [{ ...rechnung, zusatz: { leistungsdatum: "2020-09-30" } }]);
    const [, , erste] = zeilen(bytes);
    expect(feld(erste!, "Leistungsdatum")).toBe("");
    expect(feld(erste!, "Datum Zuord. Steuerperiode")).toBe("");
  });

  it("schreibt längere Konten mit Nullen am Ende, Personenkonten eine Stelle länger, und die Nummern der Kanzlei", () => {
    const zahlung: DatevExportEntry = {
      ...{ date: "2026-03-31", description: "Zahlung RE-1", voucher: "RE-1", locked: true },
      lines: [
        { account: "1200", debit: 11900, credit: 0 },
        { account: "10001", debit: 0, credit: 11900 },
      ],
    };
    const { bytes } = buildDatevBuchungsstapel({ ...header, kontenlaenge: 6, konten: new Map([["1200", "1210"]]) }, [rechnung, zahlung]);
    const [kopf, , erste, zweite, dritte] = zeilen(bytes);
    expect(kopf![13]).toBe("6");
    expect(feld(erste!, "Konto")).toBe("1000100");
    expect(feld(erste!, "Gegenkonto (ohne BU-Schlüssel)")).toBe("840000");
    expect(feld(zweite!, "Gegenkonto (ohne BU-Schlüssel)")).toBe("177600");
    expect(feld(dritte!, "Konto")).toBe("121000");
  });

  it("bleibt ohne Angaben wie bisher", () => {
    const { bytes } = buildDatevBuchungsstapel(header, [{ ...rechnung, zusatz: undefined }]);
    const [kopf, , erste] = zeilen(bytes);
    expect(kopf![13]).toBe("4");
    expect(feld(erste!, "Konto")).toBe("10001");
    expect(feld(erste!, "Beleglink")).toBe("");
  });
});
