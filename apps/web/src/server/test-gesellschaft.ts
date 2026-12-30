import type postgres from "postgres";
import { leeren } from "./test-db.ts";

/** Personengesellschaft für Datenbanktests: Firma, Gesellschafter mit Einlage und Buchungen, wie sie Bank und Belege machen */

export const TEST_KONTEN = {
  SKR03: { bank: "1200", erloes: "8400", aufwand: "4980", einlage: "1890", entnahme: "1800", taetigkeit: "4128" },
  SKR04: { bank: "1800", erloes: "4400", aufwand: "6300", einlage: "2180", entnahme: "2100", taetigkeit: "6028" },
} as const;
export type TestKontenrahmen = keyof typeof TEST_KONTEN;

const actor = "test-user";
const LEER = { street: "", postalCode: "", city: "", country: "DE", taxNumber: "", taxOffice: "", taxId: "", birthDate: null };

export async function testgesellschaft(sql: postgres.Sql) {
  const stammdaten = await import("./modules/stammdaten/index.ts");
  const buch = await import("./modules/buchhaltung/index.ts");
  const jahr = await import("./modules/jahreserklaerung/index.ts");
  const { withActor } = await import("./db/actor.ts");

  const leere = () =>
    leeren(sql)`truncate journal_lines, journal_entries, year_closings, accounting_transitions, corporate_tax_inputs, abschluss_vermerke,
      openbuch_profit_rules, openbuch_profit_advances, openbuch_profit_distributions, openbuch_partner_contributions, openbuch_partner_details,
      openbuch_partner_tax_inputs, openbuch_special_assets, gbr_assignments, gbr_special_items, gbr_shares, gbr_partners, company cascade`;

  const firma = (rechtsform: string, kontenrahmen: TestKontenrahmen) =>
    sql`insert into company (id, name, rechtsform, kontenrahmen, einkunftsart, versteuerung)
      values (1, 'Nordlicht', ${rechtsform}, ${kontenrahmen}, 'gewerbe', 'soll')`;

  /** Ein Gesellschafter, mit Einlage ab dem Beginn der Bücher; ohne `haftsumme` persönlich haftend */
  async function person(
    number: number,
    name: string,
    { einlage, haftsumme, von = null, bis = null }: { einlage?: number; haftsumme?: number; von?: string | null; bis?: string | null } = {},
  ) {
    const role = haftsumme === undefined ? "vollhafter" : "teilhafter";
    await stammdaten.gesellschafterSpeichern(actor, { ...LEER, number, name, role, person: "natuerlich", enteredOn: von, leftOn: bis, receivesNotices: false });
    if (einlage !== undefined)
      await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: number, validFrom: "2026-01-01", agreed: einlage, liability: haftsumme ?? null });
  }

  const buche = (date: string, soll: string, haben: string, cent: number, partner?: number) =>
    withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        date,
        description: "Test",
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        gbrPartnerNumber: partner ?? null,
        lines: [
          { account: soll, debit: cent, credit: 0, taxCode: null },
          { account: haben, debit: 0, credit: cent, taxCode: null },
        ],
      }),
    );

  /** Bucht die vereinbarte Einlage und zahlt sie am 5. Januar 2026 über die Bank ein */
  async function einzahlen(kontenrahmen: TestKontenrahmen, partnerNumber: number, amount: number, heute: string) {
    const k = TEST_KONTEN[kontenrahmen];
    await jahr.einlageBuchen(actor, { partnerNumber, date: "2026-01-02" }, heute);
    await buche("2026-01-05", k.bank, k.einlage, amount, partnerNumber);
    await jahr.kapitalUmbuchen(actor, { partnerNumber, date: "2026-01-05", von: "darlehen", nach: "ausstehend", amount }, heute);
  }

  const verteilung = (year: number, anteile: Record<number, number>, regel: Partial<Parameters<typeof jahr.verteilungSpeichern>[1]["regel"]> = {}) =>
    jahr.verteilungSpeichern(actor, {
      year,
      regel: { zins: 0, zinsBasis: "fest", nurAusGewinn: true, gewinnVollhafter: "variabel", gewinnTeilhafter: "variabel", verlustkonto: false, ...regel },
      vorab: [],
      schluessel: Object.entries(anteile).map(([nummer, weight]) => ({ partnerNumber: Number(nummer), weight })),
    });

  return { actor, stammdaten, buch, jahr, leere, firma, person, buche, einzahlen, verteilung };
}
export type Testgesellschaft = Awaited<ReturnType<typeof testgesellschaft>>;
