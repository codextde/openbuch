import type { Kontenrahmen, Rechtsform } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, HEUTE, hotelbeleg, reiseumgebung, salden } from "./test-reise.ts";

/* Reisen der Gesellschafter von Personengesellschaften und der Mitglieder einer eG. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("Reisekosten in Gesellschaften (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  const kontenrahmen = ["SKR03", "SKR04"] as const;

  async function gesellschaft(rechtsform: Rechtsform, kontenrahmen: Kontenrahmen) {
    await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform });
    const { gesellschafterSpeichern } = await import("../stammdaten/index.ts");
    const leer = {
      street: "",
      postalCode: "",
      city: "",
      country: "DE",
      taxNumber: "",
      taxOffice: "",
      taxId: "",
      birthDate: null,
      enteredOn: null,
      leftOn: null,
    };
    for (const [number, name, role] of [
      [1, "Kim Beispiel", "vollhafter"],
      [2, "Toni Beispiel", rechtsform === "kg" ? "teilhafter" : "vollhafter"],
    ] as const)
      await gesellschafterSpeichern(actor, { ...leer, number, name, role, person: "natuerlich", receivesNotices: false });
  }
  const beteiligte = async () =>
    (await u.sql`select distinct gbr_partner_number as nr from journal_entries where source_type in ('reisekosten', 'belegzahlung')`).map((x) => x.nr);

  it.each([
    ...kontenrahmen.flatMap((kr) => [["kg", kr, kr === "SKR03" ? "1990" : "2580"] as const, ["ohg", kr, kr === "SKR03" ? "1890" : "2180"] as const]),
    ...kontenrahmen.map((kr) => ["partg", kr, kr === "SKR03" ? "1890" : "2180"] as const),
  ])("%s, %s: Pauschalen und ausgelegtes Hotel stehen als Einlage auf dem Konto %s des Gesellschafters", async (rechtsform, kontenrahmen, einlage) => {
    await gesellschaft(rechtsform, kontenrahmen);
    const documentId = await hotelbeleg(u);
    const reise = berlin({ fahrten: [], ausgaben: [], name: "", gbrPartnerNumber: 2, belege: [{ documentId, ausgelegt: true }] });
    await expect(u.r.reiseBuchen(actor, { ...reise, gbrPartnerNumber: null }, HEUTE)).rejects.toThrow("Wähle, welcher Gesellschafter gereist ist.");
    const vorher = await salden(u);
    const { id } = await u.r.reiseBuchen(actor, reise, HEUTE);
    expect((await u.r.reiseDetail(id))!.reise.name).toBe("Toni Beispiel");
    expect((await salden(u))[einlage]).toBe(-(56_00 + 214_00));
    expect(await beteiligte()).toEqual([2]);
    await u.r.reiseStornieren(actor, { id, grund: "Falsche Person" }, HEUTE);
    expect(await salden(u)).toEqual(vorher);
    expect(await beteiligte()).toEqual([2]);
  });

  it("KG: die Verpflegung desselben Tages zählt je Gesellschafter", async () => {
    await gesellschaft("kg", "SKR04");
    const reise = (gbrPartnerNumber: number) => berlin({ fahrten: [], ausgaben: [], name: "", gbrPartnerNumber });
    await u.r.reiseBuchen(actor, reise(1), HEUTE);
    await u.r.entwurfSpeichern(actor, reise(1));
    await u.r.entwurfSpeichern(actor, reise(2));
    expect((await u.r.reisenListe()).map((r) => [r.name, r.betrag]).sort()).toEqual([
      ["Kim Beispiel", 0],
      ["Kim Beispiel", 56_00],
      ["Toni Beispiel", 56_00],
    ]);
  });

  it("eG: der Vorstand reist nach den Regeln für Beschäftigte, gegen das Verrechnungskonto", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "eg" });
    const reise = berlin({ fahrten: [], ausgaben: [] });
    await expect(u.r.reiseBuchen(actor, reise, HEUTE)).rejects.toThrow("passt nicht zur Rechtsform");
    await u.r.reiseBuchen(actor, { ...reise, reisender: "gesellschafter" }, HEUTE);
    expect(await salden(u)).toEqual({ "6664": 56_00, "3510": -56_00 });
  });
});
