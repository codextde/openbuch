import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung } from "./test-auftraege.ts";

/** Die Überweisung eines Topfs als Auftrag an die Bank: Der Topf vergisst sie nicht, wenn der Auftrag endet. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Topf und Auftrag an die Bank (Postgres)", { timeout: 180_000 }, () => {
  let u: Auftragsumgebung; // let: erst in beforeAll verbunden
  let liquiditaet: typeof import("../liquiditaet/index.ts"); // let: wie u
  let topfId: string; // let: wie u

  beforeAll(async () => {
    u = await auftragsumgebung();
    await u.zuruecksetzen();
    liquiditaet = await import("../liquiditaet/index.ts");
    const [ziel] = await u.sql<{ id: string }[]>`insert into bank_accounts (name, purpose, iban) values ('Tagesgeld', 'ruecklage', ${ANNA}) returning id`;
    const regel = { id: null, name: "Steuern", ziel: null, kontoId: ziel!.id, ab: `${u.heute.slice(0, 7)}-01`, art: "prozent", satz: 3_000, betrag: null };
    const angaben = { ...regel, konten: [], kontakte: [], arten: [], aktiv: true } as Parameters<typeof liquiditaet.topfSpeichern>[1];
    topfId = await liquiditaet.topfSpeichern(ACTOR, angaben, u.heute);
  }, 400_000);
  afterAll(() => u?.schliessen());

  const topf = async () => (await liquiditaet.topfBericht(u.heute)).toepfe[0]!;
  const vorbereiten = () => u.z.topfUeberweisungVorbereiten(ACTOR, { topfId, vonKontoId: u.konto });
  const wartende = async () => (await u.z.vorbereiteteZahlungen()).filter((x) => x.art === "eigen");

  it("behält sie nach dem Verwerfen, bietet keine zweite an und leert sich mit der Abbuchung", async () => {
    expect((await topf()).stand).toBe(3_000);
    await vorbereiten();
    const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([(await wartende())[0]!.key]));
    expect(await topf()).toMatchObject({ stand: 3_000, unterwegs: [{ betrag: 3_000, vorbereitet: false }] });
    await u.z.auftragAbbrechen(ACTOR, { id: auftrag! });
    const [wieder] = await wartende();
    expect(await topf()).toMatchObject({ stand: 3_000, unterwegs: [{ ueberweisungId: wieder!.id, betrag: 3_000, vorbereitet: true }] });
    await expect(vorbereiten()).rejects.toThrow("schon eine Überweisung");
    expect(await wartende()).toHaveLength(1);

    const { items } = await u.eingabe([wieder!.key]);
    await u.z.ueberweisungsdateiErzeugen(ACTOR, u.z.auswahlSchema.parse({ bankAccountId: u.konto, executionDate: u.heute, items }));
    const [posten] = await u.sql<
      { referenz: string }[]
    >`select end_to_end_id as referenz from openbuch_ueberweisung_posten where ueberweisung_id = ${wieder!.id}`;
    await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, end_to_end_id, dedup_hash)
      values (${u.konto}, (select id from bank_imports limit 1), ${u.heute}, -3000, 'Ich', ${ANNA}, 'Rücklage', ${posten!.referenz}, 'topf')`;
    expect(await topf()).toMatchObject({ stand: 0, unterwegs: [] });
  });
});
