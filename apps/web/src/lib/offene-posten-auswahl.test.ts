import { describe, expect, it } from "vitest";
import type { OffenerPosten } from "../server/modules/auswertungen/index.ts";
import { offenePostenExportAdresse, offenePostenSuche, postenAlter, postenGruppen, standZuAdresse } from "./offene-posten-auswahl.ts";

const posten = (fields: Partial<OffenerPosten>): OffenerPosten =>
  ({
    id: fields.number,
    party: "Nordwerk",
    contactId: "n",
    partnerNummer: "10001",
    dueDate: "2026-05-01",
    open: 100,
    daysOverdue: 0,
    ...fields,
  }) as OffenerPosten;

const LISTE = [
  posten({ number: "RE-3", open: 500, dueDate: "2026-06-20", daysOverdue: -5 }),
  posten({ number: "RE-1", open: 100, dueDate: "2026-05-01", daysOverdue: 45 }),
  posten({ number: "RE-2", party: "Ährenhof", contactId: "a", partnerNummer: "10002", open: 200, dueDate: "2026-04-01", daysOverdue: 75 }),
  posten({ number: "RE-4", party: "Zeller", contactId: null, partnerNummer: "", open: 900, dueDate: "2026-06-14", daysOverdue: 1 }),
];
const namen = (suche: Parameters<typeof postenGruppen>[1]) => postenGruppen(LISTE, suche).map((g) => g.name);

describe("Offene Posten: Gruppen und Auswahl", () => {
  it("fasst je Geschäftspartner zusammen, ohne Kontakt je Name, und sortiert die Posten nach Fälligkeit", () => {
    const gruppen = postenGruppen(LISTE, {});
    expect(gruppen.map((g) => [g.key, g.offen, g.ueberfaellig, g.faellig])).toEqual([
      ["a", 200, 200, "2026-04-01"],
      ["n", 600, 100, "2026-05-01"],
      ["name:Zeller", 900, 900, "2026-06-14"],
    ]);
    expect(gruppen[1]!.posten.map((p) => p.number)).toEqual(["RE-1", "RE-3"]);
  });

  it("sortiert Beträge zuerst absteigend, Fälligkeit zuerst aufsteigend", () => {
    expect(namen({ sort: "offen" })).toEqual(["Zeller", "Nordwerk", "Ährenhof"]);
    expect(namen({ sort: "offen", dir: "auf" })).toEqual(["Ährenhof", "Nordwerk", "Zeller"]);
    expect(namen({ sort: "faellig" })).toEqual(["Ährenhof", "Nordwerk", "Zeller"]);
    expect(namen({ dir: "ab" })).toEqual(["Zeller", "Nordwerk", "Ährenhof"]);
  });

  it("sucht in Name, Belegnummer und Kundennummer und filtert nach Fälligkeit", () => {
    expect(namen({ suche: "ähren" })).toEqual(["Ährenhof"]);
    expect(namen({ suche: "10001" })).toEqual(["Nordwerk"]);
    expect(postenGruppen(LISTE, { suche: "re-3" })[0]!.offen).toBe(500);
    expect(postenGruppen(LISTE, { faelligkeit: "offen" }).flatMap((g) => g.posten.map((p) => p.number))).toEqual(["RE-3"]);
    expect(postenGruppen(LISTE, { faelligkeit: "ueberfaellig" }).flatMap((g) => g.posten.map((p) => p.number))).toEqual(["RE-2", "RE-1", "RE-4"]);
  });

  it("teilt den offenen Betrag lückenlos nach Alter auf", () => {
    const alter = postenAlter(LISTE);
    expect(alter.map((a) => [a.anzahl, a.betrag])).toEqual([
      [1, 500],
      [1, 900],
      [1, 100],
      [1, 200],
    ]);
    const grenzen = [0, 1, 30, 31, 60, 61].map((daysOverdue) => posten({ number: "x", open: 1, daysOverdue }));
    expect(postenAlter(grenzen).map((a) => a.anzahl)).toEqual([1, 2, 2, 1]);
  });

  it("behandelt einen Stand ab heute wie heute", () => {
    expect(standZuAdresse("2025-12-31", "2026-06-15")).toBe("2025-12-31");
    expect(standZuAdresse("2026-06-15", "2026-06-15")).toBeUndefined();
    expect(standZuAdresse("2027-01-01", "2026-06-15")).toBeUndefined();
  });

  it("gibt dem Export dieselbe Auswahl mit, und die Route liest sie zurück", () => {
    const suche = { art: "lieferanten", stand: "2025-12-31", suche: "A & B", zahlungen: "ja" } as const;
    const adresse = offenePostenExportAdresse("pdf", suche);
    expect(adresse).toBe("/api/auswertungen/offene-posten/pdf?art=lieferanten&stand=2025-12-31&suche=A+%26+B&zahlungen=ja");
    const abfrage = Object.fromEntries(new URL(adresse, "http://localhost").searchParams);
    expect(offenePostenSuche.parse(abfrage)).toEqual(suche);
    expect(offenePostenExportAdresse("csv", {})).toBe("/api/auswertungen/offene-posten/csv");
  });
});
