import { describe, expect, it } from "vitest";
import { suggestMapping } from "./mapping.ts";
import { EMPLOYEE_FIELDS, employeeCandidates } from "./mitarbeiter.ts";
import { readCsvTable } from "./read.ts";

function zeile(kopf: string, werte: string) {
  const read = readCsvTable(new TextEncoder().encode(`${kopf}\n${werte}\n`), { encoding: "auto", delimiter: ";" });
  if (!read.ok) throw new Error(read.error);
  return employeeCandidates(read.table, suggestMapping(read.table.header, EMPLOYEE_FIELDS))[0]!;
}

const KOPF = "Vorname;Nachname;Geburtsdatum;Eintrittsdatum;Gehalt;StKl;Konfession;ZKF;Wochenarbeitszeit;PGR;Urlaubsanspruch";

describe("Mitarbeiter aus CSV", () => {
  it("liest Klasse in römischen Ziffern, halbe Freibeträge und die Wochenstunden je Tag", () => {
    expect(zeile(KOPF, "Nele;Hansen;12.04.1988;01.03.2021;3.450,00 €;IV;katholisch;1,5;38,5;101;28,5").value).toMatchObject({
      steuerklasse: 4,
      konfession: "rk",
      kinderfreibetraege: 1500,
      arbeitszeit: [770, 770, 770, 770, 770, 0, 0],
      art: "beschaeftigt",
      monatsgehalt: 3450_00,
      urlaubstage: 285,
    });
  });

  it("erkennt den Minijob an der Personengruppe und braucht dann keine Steuerklasse", () => {
    const z = zeile(KOPF, "Aron;Lind;03.09.1999;15.09.2024;520,00;;--;;8;109;");
    expect(z.errors).toEqual([]);
    expect(z.value).toMatchObject({ art: "minijob", steuerklasse: 1, konfession: null, urlaubstage: null });
  });

  it("nennt je Zeile alles, was nicht stimmt", () => {
    expect(zeile(KOPF, "Nele;;31.02.1988;;abc;7;jedi;;;;").errors).toEqual([
      expect.stringContaining("Monatsgehalt: „abc“"),
      "Nachname fehlt",
      "Geburtsdatum: den 31.02.1988 gibt es nicht",
      "Eintritt fehlt",
      "Steuerklasse: „7“; möglich sind 1 bis 6",
      expect.stringContaining("Kirchensteuermerkmal: „jedi“"),
    ]);
  });
});
