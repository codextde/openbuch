import { expect, it } from "vitest";
import { dunningValues } from "../mail-werte.ts";

type Rechnung = Parameters<typeof dunningValues>[1];

it("Mahnung am Sammelkontakt: Name, Ansprechpartner und Anrede gehören zum Schuldner, nicht zum Empfänger der Rechnung", () => {
  const sammelkontakt = { name: "Webshop-Kunden", strasse: "Am Markt 1", plz: "93047", ort: "Regensburg", land: "DE" };
  const empfaenger = { name: "Erika Muster", strasse: "Gartenweg 5", plz: "80331", ort: "München", land: "DE", email: "erika.muster@example.com" };
  const person = { anrede: "Frau", titel: "Dr.", vorname: "Anna", nachname: "Meier" };
  const rechnung = {
    ...{ kind: "rechnung", number: "2026-034", issueDate: "2026-09-01", dueDate: "2026-09-15", currency: "EUR", language: "de", gross: 11_900 },
    ...{ paymentMethod: "ueberweisung", skonto: [], format: "zugferd", taxTreatment: "regulaer" },
    buyer: { ...sammelkontakt, empfaenger, ansprechpartner: { name: "Dr. Anna Meier", person } },
  } as unknown as Rechnung;
  expect(dunningValues({ level: 1, total: 11_900, dueDate: "2026-10-25" }, rechnung, "")).toMatchObject({
    kunde: "Webshop-Kunden",
    ansprechpartner: "Dr. Anna Meier",
    anrede: "Sehr geehrte Frau Dr. Meier",
    vorname: "Anna",
    nachname: "Meier",
  });
});
