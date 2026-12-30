import { describe, expect, it } from "vitest";
import { angabenFuerKunden, angabenNachKundenwechsel, bedingungAmBeleg, type Belegvorgaben, OHNE_VORGABEN, preisartFuer } from "./vorgaben.ts";

const bedingung = (id: string, paymentTermDays: number, isDefault = false) => ({
  id,
  name: id,
  paymentTermDays,
  skonto: [],
  textDe: "",
  textEn: "",
  isDefault,
});
const vorgaben: Belegvorgaben = {
  bedingungen: [bedingung("standard", 14, true), bedingung("lang", 60)],
  kunden: { stamm: { paymentTermId: "lang", priceMode: "brutto", noGiroCode: true, noPaymentLink: false } },
  priceMode: "netto",
  zahlungslink: true,
  freistellungen: [],
  freistellungVorausgewaehlt: false,
};

describe("Vorgaben für einen neuen Beleg", () => {
  it("die Bedingung des Kunden, sonst der Standard, aber nicht gegen eigenes Zahlungsziel oder Skonto", () => {
    expect(angabenFuerKunden(vorgaben, "stamm", { paymentTermDays: 60 })).toMatchObject({ paymentTerm: { id: "lang" }, noGiroCode: true });
    expect(angabenFuerKunden(vorgaben, "neu", null).paymentTerm?.id).toBe("standard");
    expect(angabenFuerKunden(vorgaben, "neu", { paymentTermDays: 7 }).paymentTerm).toBeNull();
    expect(angabenFuerKunden(vorgaben, "neu", { skonto: [] }).paymentTerm).toBeNull();
    expect(angabenFuerKunden(OHNE_VORGABEN, "neu", null).paymentTerm).toBeNull();
  });

  it("beim Kundenwechsel folgt nur, was noch der Vorgabe entspricht", () => {
    const leer = angabenFuerKunden(vorgaben, "", null);
    const stamm = angabenFuerKunden(vorgaben, "stamm", { paymentTermDays: 60 });
    expect(angabenNachKundenwechsel({ ...leer, title: "Honorarnote" }, leer, stamm)).toMatchObject({ paymentTerm: { id: "lang" }, title: "Honorarnote" });
    expect(angabenNachKundenwechsel({ ...leer, paymentTerm: null }, leer, stamm).paymentTerm).toBeNull();
  });

  it("netto oder brutto vom Kunden, sonst von der Firma", () => {
    expect(preisartFuer(vorgaben, "stamm")).toBe("brutto");
    expect(preisartFuer(vorgaben, "neu")).toBe("netto");
    expect(preisartFuer(undefined, null)).toBe("netto");
  });

  it("auf der Rechnung gilt die Bedingung nur mit ihrem Ziel, auf dem Angebot immer", () => {
    const angaben = angabenFuerKunden(vorgaben, "neu", null);
    expect(bedingungAmBeleg(angaben, { paymentTermDays: 14, skonto: [] })?.id).toBe("standard");
    expect(bedingungAmBeleg(angaben, { paymentTermDays: 10, skonto: [] })).toBeNull();
    expect(bedingungAmBeleg(angaben, null)?.id).toBe("standard");
  });
});
