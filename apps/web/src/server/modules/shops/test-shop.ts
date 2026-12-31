import { addDays } from "@haben/core";
import type postgres from "postgres";
import { type Testbestellung, type Testguthaben, type Testshop, TESTSCHLUESSEL, testshop } from "@haben/import/testshop";
import { leeren } from "../../test-db.ts";
import { today } from "../../today.ts";
import type { ShopEingabe } from "./verbindung.ts";

/* Firma mit nachgebautem Webshop für die Tests mit Postgres */

export const ACTOR = "inhaber";
export const ADRESSE = {
  woocommerce: "https://shop.example",
  shopify: "test.myshopify.com",
  shopware: "https://shop.example/admin#/sw/dashboard",
  epages: "https://shop.example/epages/Kaffeeladen.admin/?ObjectID=1",
} as const;
export type Anbieter = keyof typeof ADRESSE;

/** Tag vor `n` Tagen, mittags */
export const vor = (n: number): string => `${addDays(today(), -n)}T12:00:00Z`;

const { schluessel, geheimnis, clientId, clientSecret, zugangsId, schluesselSicher, epages } = TESTSCHLUESSEL;
const EINGABE: Record<Anbieter, Record<string, string>> = {
  woocommerce: { schluessel, geheimnis },
  shopify: { clientId, clientSecret },
  shopware: { zugangsId, sicherheitsschluessel: schluesselSicher },
  epages: { token: epages },
};

export async function shopAufbau(sql: postgres.Sql) {
  const shops = await import("./index.ts");
  const psp = await import("../zahlungsdienstleister/index.ts");
  const falsch: Testshop = { bestellungen: [], guthaben: [] };
  psp.setShopAbruf(testshop(falsch));

  async function firma({ versteuerung = "ist", kleinunternehmer = false }: { versteuerung?: "ist" | "soll"; kleinunternehmer?: boolean } = {}) {
    await leeren(
      sql,
    )`truncate openbuch_shop_daten, openbuch_shop_vorgaenge, openbuch_shops, psp_connections, openbuch_oss_wechsel, openbuch_oss_registrierungen,
      openbuch_oss_einnahmen, vat_returns, allocations, import_movements, import_batches, import_sources, bank_transactions, bank_imports, bank_accounts, journal_lines,
      journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, 'SKR03', ${kleinunternehmer})`;
    falsch.bestellungen = [];
    falsch.guthaben = [];
    falsch.kundendaten = true;
    delete falsch.stoerung;
    delete falsch.fehlendeRechte;
  }

  const verbinden = (anbieter: Anbieter, mehr: Partial<ShopEingabe> = {}) =>
    shops.shopSpeichern(ACTOR, {
      anbieter,
      name: "Kaffeeladen",
      adresse: ADRESSE[anbieter],
      eingabe: EINGABE[anbieter],
      ab: addDays(today(), -40),
      belegart: "rechnung",
      zahlungen: true,
      ...mehr,
    });

  /** Bestellung vor zehn Tagen: Kaffee zu 7 %, Tasse und Versand zu 19 % */
  const bestellung = (angaben: Partial<Testbestellung> = {}): Testbestellung => {
    const id = angaben.id ?? 1001;
    return {
      id,
      nummer: `B-${id}`,
      bestellt: vor(10),
      bezahlt: vor(10),
      geaendert: vor(9),
      positionen: [
        { name: "Kaffee 1 kg", brutto: 1999, satz: 7 },
        { name: "Tasse", brutto: 1490, satz: 19, menge: 2 },
        { name: "DHL Paket", brutto: 490, satz: 19, art: "versand" },
      ],
      gebuehr: 85,
      ...angaben,
    };
  };

  const gesamt = (b: Testbestellung) => b.brutto ?? b.positionen.reduce((s, p) => s + p.brutto, 0);
  /** Dieselben Zahlungen und Erstattungen, wie Shopify Payments sie als Guthaben führt */
  const guthabenAus = (bestellungen: Testbestellung[]): Testguthaben[] =>
    bestellungen.flatMap((b) => [
      ...(b.bezahlt ? [{ id: b.id * 10, art: "CHARGE", am: b.bezahlt, brutto: gesamt(b), gebuehr: b.gebuehr ?? 0, bestellung: b.id }] : []),
      ...(b.erstattungen ?? []).map((e) => ({ id: e.id * 10 + 1, art: "REFUND", am: e.am, brutto: -e.brutto, gebuehr: 0, bestellung: b.id })),
    ]);

  const lauf = async (id: string, bestellungen: Testbestellung[]) => {
    falsch.bestellungen = bestellungen;
    falsch.guthaben = guthabenAus(bestellungen);
    const { kleinunternehmerStand } = await import("../auswertungen/index.ts");
    return shops.shopAbgleichen(id, kleinunternehmerStand);
  };

  const vorgaenge = () =>
    sql`select v.art, v.nummer, v.status, v.grund, v.zahlung_fehler, v.transaction_id is not null as bezahlt, i.kind, i.number, i.gross::int, i.tax::int, i.tax_treatment
      from openbuch_shop_vorgaenge v left join invoices i on i.id = v.invoice_id order by v.art, v.nummer, v.extern_id`;
  const konto = async (nummer: string): Promise<number> => {
    const [row] = await sql`select coalesce(sum(debit - credit), 0)::int as s from journal_lines where account = ${nummer}`;
    return row!.s as number;
  };
  const offeneUmsaetze = () =>
    sql`select t.amount::int as betrag, t.purpose from bank_transactions t where not exists (select 1 from allocations a where a.transaction_id = t.id) order by t.booking_date, t.amount desc`;

  return { shops, psp, falsch, firma, verbinden, bestellung, lauf, vorgaenge, konto, offeneUmsaetze };
}
