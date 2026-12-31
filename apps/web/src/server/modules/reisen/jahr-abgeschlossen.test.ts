import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, euer, HEUTE, hotelbeleg, reiseumgebung, salden } from "./test-reise.ts";

/* Eine Reise aus einem inzwischen abgeschlossenen Jahr stornieren und korrigieren: heute statt gar nicht. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("Reise im abgeschlossenen Jahr (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  const tage = ["2025-11-03", "2025-11-04"].map((datum, i) => ({ datum, nacht: i === 0 ? ("beleg" as const) : null }));
  const november = (angaben: Parameters<typeof berlin>[0] = {}) =>
    berlin({ beginn: "2025-11-03", ende: "2025-11-04", tage, fahrten: [], ausgaben: [], ...angaben });
  const jeJahr = async () => [await euer(2025), await euer(2026)].map((z) => Object.values(z).reduce((s, x) => s + x, 0));

  it.each(["SKR03", "SKR04"] as const)("%s: fragt nach und bucht Storno und Korrektur am heutigen Tag", async (kontenrahmen) => {
    await firma(u, { kontenrahmen, versteuerung: "ist" });
    const documentId = await hotelbeleg(u, { documentDate: "2025-11-04", serviceFrom: "2025-11-03", serviceTo: "2025-11-04" });
    const reise = november({ belege: [{ documentId, ausgelegt: true }] });
    await u.r.reiseBuchen(actor, reise, HEUTE);
    expect(await jeJahr()).toEqual([28_00 + 214_00, 0]);
    expect((await u.r.reiseDetail(reise.id!))!.gesperrt).toBeNull();
    await u.sql`insert into year_closings (year) values (2025)`;
    expect((await u.r.reiseDetail(reise.id!))!.gesperrt).toMatch(/Das Jahr 2025 ist abgeschlossen/);

    const korrektur = { id: reise.id!, grund: "Rückreise war privat" };
    await expect(u.r.reiseKorrigieren(actor, korrektur, HEUTE)).rejects.toThrow(/abgeschlossen.*heutigen Tag/);
    const { id } = await u.r.reiseKorrigieren(actor, { ...korrektur, amHeutigenTag: true }, HEUTE);
    // Das alte Jahr bleibt, wie es abgeschlossen ist
    expect(await jeJahr()).toEqual([242_00, -242_00]);
    const { eingabe } = (await u.r.reiseAlsEingabe(id))!;
    await u.r.reiseBuchen(actor, { ...eingabe, tage: eingabe.tage.map((t, i) => ({ ...t, privat: i === 1 })) }, HEUTE);
    // 14 € statt 28 €
    expect(await jeJahr()).toEqual([242_00, -14_00]);
    expect(await u.bank.openAmount(documentId)).toBe(0);
    const neue =
      await u.sql`select distinct date::text as tag from journal_entries where created_at > (select closed_at from year_closings) and source_type <> 'freigabe'`;
    expect(neue.map((x) => x.tag)).toEqual([HEUTE]);
  });

  it("nimmt eine neue Reise im abgeschlossenen Jahr nicht an", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await u.sql`insert into year_closings (year) values (2025)`;
    await expect(u.r.reiseBuchen(actor, november(), HEUTE)).rejects.toThrow(/Das Jahr 2025 ist abgeschlossen/);
    expect(await salden(u)).toEqual({});
  });
});
