import { describe, expect, it } from "vitest";
import { namensschluessel } from "./dubletten.ts";
import { lieferantErkennen, type LieferantKontakt } from "./lieferant.ts";

const kontakt = (id: string, felder: Partial<LieferantKontakt> = {}): LieferantKontakt => ({
  id,
  name: id,
  aliase: [],
  ustId: "",
  steuernummer: "",
  ibans: [],
  emails: [],
  plz: [],
  ...felder,
});
const IBAN = "DE02120300000000202051";
const hoster = kontakt("hoster", { name: "Hostwerk GmbH", ustId: "DE 811 907 980", plz: ["90402"], emails: ["rechnung@hostwerk.example"], ibans: [IBAN] });

describe("lieferantErkennen", () => {
  it("nimmt USt-IdNr. oder IBAN allein, gleich in welcher Schreibweise", () => {
    expect(lieferantErkennen({ name: "HW Cloud", ustId: "de811907980" }, [hoster]).treffer).toEqual({
      id: "hoster",
      name: "Hostwerk GmbH",
      merkmale: ["ustId"],
    });
    expect(lieferantErkennen({ name: "HW Cloud", iban: "DE02 1203 0000 0000 2020 51" }, [hoster]).treffer?.merkmale).toEqual(["iban"]);
  });

  it("nimmt den gleichen Namen ohne Rechtsform und Schreibweise", () => {
    const mueller = kontakt("m", { name: "Müller Druck GmbH" });
    expect(lieferantErkennen({ name: "MUELLER DRUCK" }, [mueller]).treffer?.merkmale).toEqual(["name"]);
  });

  it("zählt schwache Merkmale zusammen: ähnlicher Name allein steht nur zur Wahl", () => {
    const allein = lieferantErkennen({ name: "Hostwerk Rechenzentrum GmbH" }, [hoster]);
    expect(allein).toEqual({ treffer: null, zurWahl: [{ id: "hoster", name: "Hostwerk GmbH", merkmale: ["aehnlich"] }] });
    expect(lieferantErkennen({ name: "Hostwerk Rechenzentrum GmbH", plz: "90402" }, [hoster]).treffer?.merkmale).toEqual(["aehnlich", "plz"]);
    expect(lieferantErkennen({ name: "Hostwerk Rechenzentrum", email: "x@mail.hostwerk.example" }, [hoster]).treffer?.merkmale).toEqual(["aehnlich", "domain"]);
  });

  it("verknüpft nicht über Ort und Postfachanbieter", () => {
    const privat = kontakt("p", { name: "Anna Beispiel", emails: ["anna@gmx.de"], plz: ["90402"] });
    expect(lieferantErkennen({ name: "Bernd Muster", email: "bernd@gmx.de", plz: "90402" }, [privat])).toEqual({ treffer: null, zurWahl: [] });
  });

  it("nimmt bei gemeinsamer IBAN den mit passendem Namen, sonst stehen beide zur Wahl", () => {
    const anna = kontakt("anna", { name: "Anna Beispiel", ibans: [IBAN] });
    const max = kontakt("max", { name: "Max Beispiel", ibans: [IBAN] });
    expect(lieferantErkennen({ name: "Anna Beispiel", iban: IBAN }, [max, anna]).treffer?.id).toBe("anna");
    const offen = lieferantErkennen({ name: "Praxis am Markt", iban: IBAN }, [max, anna]);
    expect(offen.treffer).toBeNull();
    expect(offen.zurWahl.map((k) => k.id)).toEqual(["anna", "max"]);
  });

  it("verknüpft bei widersprechender USt-IdNr. nicht, außer der Name wurde schon von Hand gewählt", () => {
    const gelesen = { name: "Hostwerk GmbH", ustId: "DE136695976" };
    expect(lieferantErkennen(gelesen, [hoster])).toEqual({ treffer: null, zurWahl: [{ id: "hoster", name: "Hostwerk GmbH", merkmale: ["name"] }] });
    const gelernt = { ...hoster, aliase: [namensschluessel("HW Cloud Sarl")] };
    expect(lieferantErkennen({ ...gelesen, name: "HW Cloud Sarl" }, [gelernt]).treffer?.merkmale).toEqual(["alias"]);
  });

  it("erkennt den gelernten Namen; für zwei Kontakte gelernt steht er zur Wahl", () => {
    const eins = kontakt("a", { name: "Eins GmbH", aliase: [namensschluessel("Zahlwerk")] });
    const zwei = kontakt("b", { name: "Zwei GmbH", aliase: [namensschluessel("Zahlwerk")] });
    expect(lieferantErkennen({ name: "ZAHLWERK" }, [eins]).treffer?.id).toBe("a");
    expect(lieferantErkennen({ name: "Zahlwerk" }, [eins, zwei]).zurWahl).toHaveLength(2);
  });
});
