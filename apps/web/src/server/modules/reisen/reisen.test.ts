import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, euer, HEUTE, hotelbeleg, reiseumgebung, salden } from "./test-reise.ts";

const konten = {
  SKR03: { km: "4673", essen: "4674", neben: "4670", einlage: "1890", verb: "1755", kmAn: "4668", essenAn: "4664", nebenAn: "4660", ges: "0730", bank: "1200" },
  SKR04: { km: "6673", essen: "6674", neben: "6670", einlage: "2180", verb: "3790", kmAn: "6668", essenAn: "6664", nebenAn: "6650", ges: "3510", bank: "1800" },
} as const;

describe.skipIf(!testDatabaseUrl)("Reisekosten (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  const mitarbeiter = () => ({ reisender: "mitarbeiter" as const, employeeId: u.employeeId, name: "" });
  const buchungstexte = async () =>
    (await u.sql<{ description: string }[]>`select description from journal_entries order by created_at, id`).map((e) => e.description);

  describe.each(["SKR03", "SKR04"] as const)("%s", (kontenrahmen) => {
    const k = konten[kontenrahmen];

    it("bucht die Reise des Inhabers gegen Einlage, mit den Zeilen der Pauschalen in der EÜR, und storniert sie am selben Tag", async () => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const reise = berlin();
      expect(await u.r.reiseBuchen(actor, reise, HEUTE)).toEqual({ id: reise.id, nummer: "RK-2026-0001" });
      // Dasselbe Absenden noch einmal bucht nicht doppelt
      expect(await u.r.reiseBuchen(actor, reise, HEUTE)).toEqual({ id: reise.id, nummer: "RK-2026-0001" });
      expect(await salden(u)).toEqual({ [k.km]: 150_00, [k.essen]: 56_00, [k.neben]: 24_00, [k.einlage]: -230_00 });
      expect(await buchungstexte()).toEqual(["Reisekosten RK-2026-0001 · Berlin"]);
      expect(await euer()).toEqual({ "pauschale:fahrt": 150_00, "pauschale:verpflegung": 56_00, "ausgabe:reisenebenkosten": 24_00 });
      await u.r.reiseStornieren(actor, { id: reise.id!, grund: "Falscher Tag" }, HEUTE);
      expect(await salden(u)).toEqual({});
      const tage = await u.sql`select date::text as tag, count(*)::int as n from journal_entries group by date`;
      expect(tage.map((t) => [t.tag, t.n])).toEqual([["2026-10-07", 2]]);
      await expect(u.r.reiseStornieren(actor, { id: reise.id!, grund: "Noch einmal" }, HEUTE)).rejects.toThrow(/schon storniert/);
    });

    it("bucht die Reise einer beschäftigten Person auf einen Posten; Bank und Storno der Zuordnung gleichen ihn aus und öffnen ihn wieder", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const reise = berlin({ ...mitarbeiter(), tage: berlin().tage.map((t, i) => ({ ...t, mahlzeiten: i === 1 ? { fruehstueck: 0 } : {} })) });
      await u.r.reiseBuchen(actor, reise, HEUTE);
      // 14 + (28 − 5,60) + 14 = 50,40 €
      expect(await salden(u)).toEqual({ [k.kmAn]: 150_00, [k.essenAn]: 50_40, [k.nebenAn]: 24_00, [k.verb]: -224_40 });
      expect(await buchungstexte()).toEqual(["Reisekosten RK-2026-0001"]);
      expect(await euer()).toEqual({});
      const detail = (await u.r.reiseDetail(reise.id!))!;
      expect([detail.reise.name, detail.offen, detail.stand]).toEqual(["Alex Beispiel", 224_40, "gebucht"]);
      const zahlung = { kind: "posten" as const, posten: { postenId: detail.postenId!, teil: "kapital" as const } };
      const zuViel = await umsatz(u, -300_00, "2026-10-20", "Alex Beispiel");
      await expect(u.bank.allocate(actor, { ...zahlung, transactionId: zuViel, amount: -300_00 })).rejects.toThrow(/Offen sind 224,40/);
      const transactionId = await umsatz(u, -224_40, "2026-10-20", "Alex Beispiel");
      await u.bank.allocate(actor, { ...zahlung, transactionId, amount: -224_40 });
      expect(await salden(u)).toMatchObject({ [k.bank]: -224_40 });
      expect((await salden(u))[k.verb]).toBeUndefined();
      expect((await u.r.reisenListe())[0]).toMatchObject({ betrag: 224_40, offen: null });
      expect(await euer()).toEqual({ personal: 224_40 });
      expect((await buchungstexte()).join()).not.toContain("Alex");
      await expect(u.r.reiseStornieren(actor, { id: reise.id!, grund: "Doppelt" }, HEUTE)).rejects.toThrow(/schon 224,40/);
      const [zuordnung] = await u.sql`select id from allocations where transaction_id = ${transactionId}`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, HEUTE);
      expect((await u.r.reiseDetail(reise.id!))!.offen).toBe(224_40);
      await u.r.reiseStornieren(actor, { id: reise.id!, grund: "Doppelt" }, HEUTE);
      expect((await salden(u))[k.verb]).toBeUndefined();
      expect(await euer()).toEqual({});
    });

    it("bezahlt ausgelegte Belege mit der Reise und öffnet sie mit dem Storno wieder", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "gmbh" });
      const documentId = await hotelbeleg(u);
      const reise = berlin({ reisender: "gesellschafter", belege: [{ documentId, ausgelegt: true }], fahrten: [], ausgaben: [] });
      await u.r.reiseBuchen(actor, reise, HEUTE);
      expect(await u.bank.openAmount(documentId)).toBe(0);
      expect((await salden(u))[k.ges]).toBe(-(56_00 + 214_00));
      expect((await u.r.reisenListe())[0]).toMatchObject({ betrag: 270_00, offen: null });
      await expect(u.r.reiseBuchen(actor, berlin({ reisender: "gesellschafter", belege: [{ documentId, ausgelegt: false }] }), HEUTE)).rejects.toThrow(
        /gehört schon zur Reise RK-2026-0001/,
      );
      const [zahlung] = await u.sql`select id from openbuch_belegzahlungen`;
      await expect(u.bank.storniereBelegzahlung(actor, zahlung!.id, HEUTE)).rejects.toThrow(/gehört zu einer Reise/);
      const { id: neu } = await u.r.reiseKorrigieren(actor, { id: reise.id!, grund: "Falscher Ort" }, HEUTE);
      expect(await u.bank.openAmount(documentId)).toBe(214_00);
      expect((await salden(u))[k.ges]).toBeUndefined();
      expect(await u.r.reiseDetail(neu)).toMatchObject({ stand: "entwurf", ersetzt: { nummer: "RK-2026-0001" }, belege: [{ documentId, ausgelegt: true }] });
    });
  });

  it("teilt eine Reise über den Jahreswechsel auf beide Jahre auf und bucht nichts in einen gesperrten Zeitraum", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const tage = ["2025-12-30", "2025-12-31", "2026-01-01"].map((datum, i) => ({ datum, nacht: i < 2 ? ("beleg" as const) : null }));
    const reise = berlin({ beginn: "2025-12-30", ende: "2026-01-01", tage, fahrten: [], ausgaben: [] });
    await u.r.reiseBuchen(actor, reise, HEUTE);
    const buchungen =
      await u.sql`select e.date::text as tag, sum(l.debit)::int as soll from journal_entries e join journal_lines l on l.entry_id = e.id group by e.id order by e.date`;
    expect(buchungen.map((b) => [b.tag, b.soll])).toEqual([
      ["2025-12-31", 42_00],
      ["2026-01-01", 14_00],
    ]);
  });

  it("nimmt je Tag nur die höhere Pauschale, auch neben einer einzeln gebuchten", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const { createPauschale } = await import("../buchhaltung/index.ts");
    await createPauschale(actor, { art: "verpflegung", date: "2026-10-06", tag: "eintaegig", description: "Kunde" } as never, HEUTE);
    await u.r.reiseBuchen(actor, berlin({ fahrten: [], ausgaben: [] }), HEUTE);
    // 14 + (28 − 14) + 14
    expect(await salden(u)).toEqual({ "4674": 56_00, "1890": -56_00 });
  });

  it("bereitet eine Überweisung vor, löscht sie mit dem Storno und zahlt sonst bar aus der Kasse", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const reise = berlin({ ...mitarbeiter(), fahrten: [], ausgaben: [] });
    await u.r.reiseBuchen(actor, reise, HEUTE);
    const erste = await u.r.reiseUeberweisen(actor, reise.id!);
    expect(await u.r.reiseUeberweisen(actor, reise.id!)).toEqual(erste);
    const vorbereitet = () => u.sql`select empfaenger, iban, betrag::int as betrag, zweck, art from openbuch_ueberweisungen`;
    expect([...(await vorbereitet())]).toEqual([
      { empfaenger: "Alex Beispiel", iban: "DE02120300000000202051", betrag: 56_00, zweck: "Reisekosten RK-2026-0001", art: "frei" },
    ]);
    await expect(u.r.reiseAuszahlung(reise.id!)).rejects.toThrow(/schon eine Überweisung/);
    const { id: neu } = await u.r.reiseKorrigieren(actor, { id: reise.id!, grund: "Bar gewünscht" }, HEUTE);
    expect(await vorbereitet()).toHaveLength(0);
    const eingabe = (await u.r.reiseAlsEingabe(neu))!.eingabe;
    expect((await u.r.reiseBuchen(actor, eingabe, HEUTE)).nummer).toBe("RK-2026-0002");
    const { postenId, offen } = await u.r.reiseAuszahlung(neu);
    await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 100_00 }, HEUTE);
    const zeile = await u.bank.buchePostenBar(actor, { postenId, date: "2026-10-20", amount: -offen }, HEUTE);
    expect(zeile).toMatchObject({ kind: "posten", amount: -56_00, text: "Reisekosten RK-2026-0002" });
    expect((await u.r.reiseDetail(neu))!.offen).toBe(0);
    await u.bank.reverseCashEntry(actor, zeile.id, HEUTE);
    expect((await u.r.reiseDetail(neu))!.offen).toBe(56_00);
  });

  it("zeigt und ändert Reisen von Beschäftigten nur mit dem Recht „Lohn“", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const { mitSicht } = await import("../../rechte/sicht.ts");
    const ohneLohn = <T>(work: () => T) => mitSicht((was) => was === "buchhaltung", work);
    const reise = berlin(mitarbeiter());
    await u.r.entwurfSpeichern(actor, reise);
    await ohneLohn(async () => {
      expect(await u.r.reisenListe()).toEqual([]);
      expect(await u.r.reiseDetail(reise.id!)).toBeNull();
      expect(await u.r.reisePdf(reise.id!, HEUTE)).toBeNull();
      expect((await u.r.reiseVorgaben()).personen).toEqual([]);
      await expect(u.r.reiseBuchen(actor, reise, HEUTE)).rejects.toThrow(/Recht „Lohn“/);
      await expect(u.r.entwurfLoeschen(actor, reise.id!)).rejects.toThrow(/gibt es nicht/);
    });
    expect(await u.r.reisenListe()).toHaveLength(1);
  });

  it("findet Fahrten im Fahrtenbuch und Belege im Zeitraum und nennt frühere Reisen an dasselbe Ziel", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const log = await import("../fahrtenbuch/index.ts");
    const auto = await log.createVehicle(actor, { name: "Kombi", licensePlate: "XX-HB 1", assignment: "privat", assetId: null, leasedVehicleId: null });
    await log.createTrip(
      actor,
      {
        vehicleId: auto.id,
        kind: "betrieblich",
        startDate: "2026-10-05",
        endDate: "2026-10-05",
        startKm: 100,
        endKm: 612,
        destination: "Berlin",
        detour: "",
        purpose: "Messe",
        partner: "",
      } as never,
      HEUTE,
    );
    const documentId = await hotelbeleg(u);
    const frage = { id: crypto.randomUUID(), reisender: "inhaber" as const, employeeId: null, gbrPartnerNumber: null, name: "Robin Muster", ziel: "berlin" };
    const umfeld = await u.r.reiseUmfeld({ ...frage, beginn: "2026-10-05", ende: "2026-10-07" });
    expect(umfeld.belege).toMatchObject([
      { documentId, datum: "2026-10-07", text: `Hotel Beispiel GmbH · H-${u.zaehler}`, betrag: 214_00, gebucht: true, zahlung: "bank" },
    ]);
    expect(umfeld.fahrten).toMatchObject([{ datum: "2026-10-05", strecke: "Berlin", km: 512_000, privat: true, schonIn: null }]);
    const { tripId } = umfeld.fahrten[0]!;
    const fahrten = [{ datum: "2026-10-05", strecke: "Berlin", km: 512_000, fahrzeug: "pkw", tripId }];
    await u.r.reiseBuchen(actor, berlin({ fahrten }), HEUTE);
    const danach = await u.r.reiseUmfeld({ ...frage, beginn: "2026-10-05", ende: "2026-10-12" });
    expect(danach.fahrten[0]!.schonIn).toBe("RK-2026-0001");
    expect(danach.schon).toHaveLength(3);
    expect((await u.r.reiseUmfeld({ ...frage, beginn: "2026-10-12", ende: "2026-10-13" })).einsatzortSeit).toBe("2026-10-05");
    expect((await u.r.reiseUmfeld({ ...frage, beginn: "2026-11-30", ende: "2026-12-01" })).einsatzortSeit).toBeNull();
  });

  it("erstellt die Abrechnung als PDF", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const reise = berlin({ belege: [{ documentId: await hotelbeleg(u), ausgelegt: true }] });
    await u.r.reiseBuchen(actor, reise, HEUTE);
    const datei = (await u.r.reisePdf(reise.id!, HEUTE))!;
    expect(datei.filename).toBe("Reisekosten-RK-2026-0001-Berlin-Testfirma.pdf");
    expect(new TextDecoder().decode(datei.pdf.slice(0, 5))).toBe("%PDF-");
  });
});
