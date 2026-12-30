import { describe, expect, it } from "vitest";
import { legalFooterIssues, legalInFooter } from "../footer-legal.ts";
import { legalFooterValues } from "../footer-template.ts";
import { legalInfo, legalInfoGaps, type LegalInfoSource, nameShowsLegalForm } from "../geschaeftsbrief.ts";

const firma: LegalInfoSource = {
  name: "Nordlicht OHG",
  rechtsform: "ohg",
  sitz: "Bremen",
  ort: "Bremen",
  registergericht: "Amtsgericht Bremen",
  registernummer: "HRA 4711",
  geschaeftsfuehrer: "",
  aufsichtsratVorsitz: "",
};

describe("Pflichtangaben auf Geschäftsbriefen", () => {
  it("OHG und KG nennen Sitz und Register, keine Geschäftsführung (§§ 125, 177a HGB)", () => {
    expect(legalInfoGaps(firma)).toEqual([]);
    expect(legalInfo(firma)).toEqual({
      registerOnly: true,
      seat: "Bremen",
      registerCourt: "Amtsgericht Bremen",
      registerNumber: "HRA 4711",
      managingDirectors: [],
    });
    expect(legalInfoGaps({ ...firma, registernummer: "" })).toEqual(["Registernummer fehlt"]);
  });

  it("die GmbH & Co. KG nennt dazu die Komplementärin mit Register und Geschäftsführern", () => {
    const kg: LegalInfoSource = { ...firma, name: "Nordlicht GmbH & Co. KG", rechtsform: "gmbh_co_kg" };
    expect(legalInfoGaps(kg)).toEqual(["Firma der Komplementärin fehlt", "Register der Komplementärin fehlt", "Geschäftsführer fehlt"]);
    const voll = {
      ...kg,
      geschaeftsfuehrer: "Erika Mustermann",
      komplementaerin: "Nordlicht Verwaltungs GmbH",
      komplementaerinRegistergericht: "Amtsgericht Bremen",
      komplementaerinRegisternummer: "HRB 12345",
    };
    expect(legalInfoGaps(voll)).toEqual([]);
    expect(legalFooterValues(legalInfo(voll)).komplementaerin).toBe("Nordlicht Verwaltungs GmbH, Bremen, Amtsgericht Bremen, HRB 12345");
  });

  it("die eG nennt ihren Vorstand (§ 25a GenG), die GbR nichts", () => {
    const eg: LegalInfoSource = { ...firma, name: "Nordlicht eG", rechtsform: "eg", registernummer: "GnR 12" };
    expect(legalInfoGaps(eg)).toEqual(["Vorstand fehlt"]);
    expect(legalInfo({ ...eg, geschaeftsfuehrer: "Erika Mustermann" })?.board).toBe(true);
    expect(legalInfo({ ...firma, rechtsform: "gbr" })).toBeUndefined();
  });

  it("eine GmbH in Gründung heißt „i. Gr.“ und vermisst keine Registernummer (§ 11 GmbHG)", () => {
    const gmbh: LegalInfoSource = {
      ...firma,
      name: "Nordlicht GmbH",
      rechtsform: "gmbh",
      registernummer: "",
      geschaeftsfuehrer: "Erika Mustermann",
      inGruendung: true,
    };
    expect(legalInfoGaps(gmbh)).toEqual([]);
    expect(legalInfo(gmbh)?.legalForm).toBe("GmbH i. Gr.");
    expect(legalInfo({ ...gmbh, name: "Nordlicht GmbH i. Gr." })?.legalForm).toBeUndefined();
    expect(legalInfoGaps({ ...gmbh, inGruendung: false })).toEqual(["Registernummer fehlt"]);
  });

  it("erkennt den Rechtsformzusatz im Namen", () => {
    expect(nameShowsLegalForm("Muster & Partner Rechtsanwälte mbB", "partg")).toBe(true);
    expect(nameShowsLegalForm("Muster Rechtsanwälte", "partg")).toBe(false);
    expect(nameShowsLegalForm("Muster UG (haftungsbeschränkt) & Co. KG", "gmbh_co_kg")).toBe(true);
    expect(nameShowsLegalForm("Muster KG", "gmbh_co_kg")).toBe(false);
    expect(nameShowsLegalForm("Muster Handels OHG", "ohg")).toBe(true);
    expect(nameShowsLegalForm("Kgmuster", "kg")).toBe(false);
    expect(nameShowsLegalForm("Wohnen Nord eG", "eg")).toBe(true);
    expect(nameShowsLegalForm("Regional", "eg")).toBe(false);
  });

  it("die eigene Fußzeile braucht die Angaben ihrer Rechtsform", () => {
    const register = ["{firma}", "{rechtsform}\n{sitz}\n{registergericht}\n{registernummer}"];
    expect(legalFooterIssues(register, { rechtsform: "ohg", legalAsColumn: false })).toEqual([]);
    expect(legalInFooter(register, legalInfo(firma))).toBe(true);
    expect(legalFooterIssues(register, { rechtsform: "gmbh_co_kg", legalAsColumn: false })[0]).toContain("{komplementaerin}");
    expect(legalFooterIssues(["{firma}", "{sitz}"], { rechtsform: "eg", legalAsColumn: false })[0]).toContain("§ 25a GenG");
    expect(legalFooterIssues(["{firma}", "{sitz}"], { rechtsform: "gbr", legalAsColumn: false })).toEqual([]);
  });
});
