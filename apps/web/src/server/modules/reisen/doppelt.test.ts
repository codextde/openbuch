import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, HEUTE, reiseumgebung, salden } from "./test-reise.ts";

/* Je Person und Tag eine Verpflegungspauschale, je Fahrt im Fahrtenbuch einmal Kilometergeld. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("Reisekosten nicht doppelt (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  const verpflegung = async (date: string) => {
    const { createPauschale } = await import("../buchhaltung/index.ts");
    return createPauschale(actor, { art: "verpflegung", date, tag: "eintaegig", description: "Kunde" } as never, HEUTE);
  };
  const nurEssen = (angaben: Parameters<typeof berlin>[0] = {}) => berlin({ fahrten: [], ausgaben: [], ...angaben });
  /** Ein Tag bei einem Kunden: 14 € */
  const tagesreise = (angaben: Parameters<typeof berlin>[0] = {}) =>
    nurEssen({ ende: "2026-10-05", uebernachtung: false, tage: [{ datum: "2026-10-05", nacht: null }], ...angaben });
  const gesamt = async () => (await u.r.reisenListe()).reduce((s, r) => s + r.betrag, 0);

  it("bucht keine einzelne Pauschale zu einem Tag, den schon eine Reise des Inhabers abrechnet", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const tage = berlin().tage.map((t, i) => ({ ...t, ...(i === 1 && { privat: true, nacht: null }) }));
    const reise = nurEssen({ tage });
    await u.r.reiseBuchen(actor, reise, HEUTE);
    await expect(verpflegung("2026-10-05")).rejects.toThrow(/steht die Verpflegung schon in der Reise RK-2026-0001/);
    // Am privaten Tag dazwischen rechnet die Reise nichts ab
    await verpflegung("2026-10-06");
    await verpflegung("2026-10-08");
    await u.r.reiseStornieren(actor, { id: reise.id!, grund: "Ausgefallen" }, HEUTE);
    await verpflegung("2026-10-05");
    expect(await salden(u)).toEqual({ "4674": 42_00, "1890": -42_00 });

    const andere = tagesreise({ reisender: "mitarbeiter", employeeId: u.employeeId, name: "", beginn: "2026-10-12", ende: "2026-10-12" });
    await u.r.reiseBuchen(actor, { ...andere, tage: [{ datum: "2026-10-12", nacht: null }] }, HEUTE);
    await verpflegung("2026-10-12");
  });

  it("auch nicht, wenn Reise und Pauschale im selben Moment gebucht werden", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await Promise.allSettled([u.r.reiseBuchen(actor, tagesreise(), HEUTE), verpflegung("2026-10-05"), u.r.reiseBuchen(actor, tagesreise(), HEUTE)]);
    expect(await salden(u)).toEqual({ "4674": 14_00, "1890": -14_00 });
  });

  it("nimmt eine Fahrt aus dem Fahrtenbuch nur in eine Reise auf und zeigt sie nur mit dessen Recht", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const log = await import("../fahrtenbuch/index.ts");
    const auto = await log.createVehicle(actor, { name: "Kombi", licensePlate: "XX-HB 1", assignment: "privat", assetId: null, leasedVehicleId: null });
    const tag = { kind: "betrieblich", startDate: "2026-10-05", endDate: "2026-10-05", startKm: 100, endKm: 612 };
    const ziel = { destination: "Berlin", detour: "", purpose: "Messe", partner: "" };
    await log.createTrip(actor, { vehicleId: auto.id, ...tag, ...ziel } as never, HEUTE);
    const person = { id: crypto.randomUUID(), reisender: "inhaber" as const, employeeId: null, gbrPartnerNumber: null, name: "Robin Muster" };
    const umfeld = () => u.r.reiseUmfeld({ ...person, ziel: "Berlin", beginn: "2026-10-05", ende: "2026-10-07" });
    const { tripId } = (await umfeld()).fahrten[0]!;
    const { mitSicht } = await import("../../rechte/sicht.ts");
    expect((await mitSicht((was) => was !== "anlagen", umfeld)).fahrten).toEqual([]);

    const fahrt = { datum: "2026-10-05", strecke: "Berlin", km: 512_000, fahrzeug: "pkw", tripId };
    await expect(u.r.reiseBuchen(actor, berlin({ fahrten: [fahrt, fahrt] }), HEUTE)).rejects.toThrow(/steht doppelt in der Reise/);
    const erste = berlin({ fahrten: [fahrt], ausgaben: [] });
    await u.r.reiseBuchen(actor, erste, HEUTE);
    const zweite = tagesreise({ reisender: "mitarbeiter", employeeId: u.employeeId, name: "", fahrten: [fahrt] });
    await expect(u.r.reiseBuchen(actor, zweite, HEUTE)).rejects.toThrow(/Die Fahrt „Berlin“ aus dem Fahrtenbuch steht schon in der Reise RK-2026-0001/);
    await u.r.reiseStornieren(actor, { id: erste.id!, grund: "Falsche Person" }, HEUTE);
    expect((await u.r.reiseBuchen(actor, zweite, HEUTE)).nummer).toBe("RK-2026-0002");
  });

  it("erkennt den Inhaber in jeder Schreibweise seines Namens", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await u.r.reiseBuchen(actor, tagesreise({ name: "Robin Muster" }), HEUTE);
    expect(await gesamt()).toBe(14_00);
    await u.r.entwurfSpeichern(actor, tagesreise({ name: "R. Muster" }));
    expect(await gesamt()).toBe(14_00);
  });

  it("erkennt Gesellschafter am Namen, ohne auf Groß- und Kleinschreibung oder Leerzeichen zu achten", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll", rechtsform: "gmbh" });
    const gesellschafter = (name: string) => tagesreise({ reisender: "gesellschafter", name });
    await u.r.reiseBuchen(actor, gesellschafter("Kim Beispiel"), HEUTE);
    await u.r.entwurfSpeichern(actor, gesellschafter(" kim  beispiel"));
    expect(await gesamt()).toBe(14_00);
    await u.r.entwurfSpeichern(actor, gesellschafter("Toni Beispiel"));
    expect(await gesamt()).toBe(28_00);
  });
});
