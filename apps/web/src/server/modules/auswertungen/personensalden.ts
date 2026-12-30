import {
  ACCOUNTS,
  type Bericht,
  berichtCsv,
  addDays,
  type Cents,
  type PersonenkontoRolle,
  PERSONENKONTO_BEREICH,
  type SaldenZeile,
  saldoSeite,
  wirtschaftsjahrZu,
} from "@haben/core";
import { buildBerichtPdf } from "@haben/dokumente";
import { sql } from "drizzle-orm";
import { PERSONEN_TITEL, type PersonenArt } from "../../../lib/konten-auswahl.ts";
import { db } from "../../db/index.ts";
import { bilanzBeginn, kontenrahmenDesJahres, type LedgerRange, saldoZellen, zeitraumDateiname, zeitraumKopf } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { offenePosten } from "./offene-posten-liste.ts";

/*
 * Saldenliste der Debitoren und Kreditoren: was hinter den Sammelkonten Forderungen und Verbindlichkeiten je Kunde und Lieferant steht,
 * aus denselben Buchungen und mit den Nummern des DATEV-Exports (datev-vorgaenge.ts). Eine offene Rechnung gilt über das Jahr hinaus,
 * deshalb zählt die Eröffnung alle früheren Jahre, auch bei EÜR.
 */

const ROLLE = { kunden: "debitor", lieferanten: "kreditor" } as const satisfies Record<PersonenArt, PersonenkontoRolle>;

export type PersonenZeile = Omit<SaldenZeile, "kontenrahmen" | "account" | "vortrag"> & {
  contactId: string | null;
  /** DATEV-Personenkonto, wenn der Kontakt eins hat */
  konto: string;
  /** Kunden- bzw. Lieferantennummer */
  nummer: string;
  /** Heute offene Rechnungen bzw. Belege */
  posten: number;
};

export interface Personensalden {
  art: PersonenArt;
  /** Nummern der Sammelkonten, deren Saldo die Summe ist */
  sammelkonto: string;
  zeilen: PersonenZeile[];
}

type Zeile = { contact_id: string | null; name: string | null; beleg_name: string | null; konto: string | null; nummer: string | null } & Record<
  "eroeffnung" | "soll" | "haben" | "soll_jahr" | "haben_jahr",
  string
>;

/**
 * Buchungen auf Sammel- und Personenkonten je Kontakt, ohne Kontakt je Lieferant, wie ihn der Beleg nennt. Eine Eröffnung nach dem Wechsel zur Bilanz (`wechsel`) wiederholt nur, was schon
 * gebucht ist; eine Eröffnung nach einem Umzug hat keinen Kontakt und bleibt als „Ohne Kontakt“ stehen.
 */
async function abfrage(rolle: PersonenkontoRolle, { from, to }: LedgerRange, jahresbeginn: string, wechsel: string | null): Promise<Zeile[]> {
  const konto = (kr: "SKR03" | "SKR04") => ACCOUNTS[kr][rolle === "debitor" ? "forderungen" : "verbindlichkeiten"];
  const { von, bis } = PERSONENKONTO_BEREICH[rolle];
  const nummern = sql.raw(rolle === "debitor" ? "k.debitor_nr" : "k.kreditor_nr");
  const nummer = sql.raw(rolle === "debitor" ? "k.kundennummer" : "k.lieferantennummer");
  // Generalumkehr wie in der Saldenliste (ledger.ts): Eine Gegenbuchung mindert die Ursprungsseite
  const rows = await db.execute<Zeile>(sql`
    with zeilen as (
      select e.date, e.source_type, e.source_id, l.account, l.debit - l.credit as saldo,
        case when e.reverses_id is null then l.debit else -l.credit end as soll,
        case when e.reverses_id is null then l.credit else -l.debit end as haben
      from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.date < ${to}
        and ((e.kontenrahmen = 'SKR03' and l.account = ${konto("SKR03")}) or (e.kontenrahmen = 'SKR04' and l.account = ${konto("SKR04")})
          or (l.account ~ '^\\d{5}$' and l.account between ${String(von)} and ${String(bis)}))
        and (${wechsel}::date is null or e.source_type <> 'eroeffnung' or e.date < ${wechsel}::date)
    ), belege as (
      select z.*,
        case when z.source_type = 'invoice' then z.source_id else coalesce(a.invoice_id, w.invoice_id, c.invoice_id, s.invoice_id) end as invoice_id,
        case when z.source_type in ('document', 'freigabe', 'belegzahlung') then z.source_id
          else coalesce(a.document_id, w.document_id, d.document_id) end as document_id
      from zeilen z
        left join allocations a on z.source_type = 'allocation' and a.id = z.source_id
        left join write_offs w on z.source_type = 'ausbuchung' and w.id = z.source_id
        left join cash_entries c on z.source_type = 'kasse' and c.id = z.source_id
        left join invoice_settlements s on z.source_type = 'verrechnung' and s.id = z.source_id
        left join document_settlements d on z.source_type = 'verrechnung' and d.id = z.source_id
    ), kontakt_je_beleg as (
      select b.id, haben_openbuch_datev_kontakt(b.kontakt, ${rolle}) as contact_id
      from (
        select i.id, coalesce((select o.contact_id from invoices o where o.id = i.corrects_id), i.contact_id) as kontakt
          from invoices i where i.id in (select invoice_id from belege)
        union all select id, supplier_contact_id from documents where id in (select document_id from belege)
      ) b
    )
    select k.id as contact_id, k.name, max(b.beleg_name) as beleg_name, coalesce(max(p.nummer)::text, ${nummern}::text, max(b.personenkonto)) as konto, ${nummer} as nummer,
      sum(b.saldo) filter (where b.date < ${from}) as eroeffnung,
      sum(b.soll) filter (where b.date >= ${from}) as soll, sum(b.haben) filter (where b.date >= ${from}) as haben,
      sum(b.soll) filter (where b.date >= ${jahresbeginn}) as soll_jahr, sum(b.haben) filter (where b.date >= ${jahresbeginn}) as haben_jahr
    from (
        select belege.*, kb.contact_id, nullif(btrim(d.supplier_name), '') as beleg_name, case when belege.account ~ '^\\d{5}$' then belege.account end as personenkonto
        from belege left join kontakt_je_beleg kb on kb.id = coalesce(belege.invoice_id, belege.document_id)
          left join documents d on d.id = belege.document_id
      ) b
      left join contacts k on k.id = b.contact_id or (b.contact_id is null and ${nummern}::text = b.personenkonto)
      left join datev_personenkonten p on p.contact_id = k.id and p.rolle = ${rolle}
    group by k.id, case when k.id is null then b.personenkonto end, case when k.id is null and b.personenkonto is null then lower(b.beleg_name) end`);
  return [...rows];
}

/** Kontakte der Rolle ohne Buchung auf dem Sammelkonto, für „auch ohne Buchungen“ */
async function leere(rolle: PersonenkontoRolle, da: ReadonlySet<string>): Promise<PersonenZeile[]> {
  const spalten = sql.raw(
    rolle === "debitor"
      ? "id, name, debitor_nr::text as konto, kundennummer as nummer from contacts where is_customer"
      : "id, name, kreditor_nr::text as konto, lieferantennummer as nummer from contacts where is_supplier",
  );
  const rows = await db.execute<{ id: string; name: string; konto: string | null; nummer: string | null }>(sql`select ${spalten} and archived_at is null`);
  return [...rows]
    .filter((k) => !da.has(k.id))
    .map((k) => ({ contactId: k.id, name: k.name, konto: k.konto ?? "", nummer: k.nummer ?? "", posten: 0, ...LEER }));
}

const gleich = (name: string) => name.trim().toLowerCase();

const LEER = { eroeffnung: 0, soll: 0, haben: 0, sollJahr: 0, habenJahr: 0, saldo: 0 };

export async function personensalden(art: PersonenArt, range: LedgerRange, heute: string, mitLeeren = false): Promise<Personensalden> {
  const company = await loadCompany();
  const rolle = ROLLE[art];
  const { von, bis } = wirtschaftsjahrZu(range.from, wirtschaftsjahrEinstellung(company));
  const kontenrahmen = await kontenrahmenDesJahres({ from: von, to: addDays(bis, 1) }, company.kontenrahmen);
  const beginn = bilanzBeginn(company);
  const [vorher] = beginn ? await db.execute<{ da: boolean }>(sql`select exists (select 1 from journal_entries where date < ${beginn}) as da`) : [];
  const [rows, offen] = await Promise.all([abfrage(rolle, range, von, vorher?.da ? beginn : null), offenePosten(art, undefined, heute)]);
  const posten = (r: Zeile) =>
    r.contact_id === null && r.konto
      ? 0
      : offen.posten.filter((p) => p.contactId === r.contact_id && (r.contact_id !== null || gleich(p.party) === gleich(r.beleg_name || "–"))).length;
  const zeilen = rows
    .map((r): PersonenZeile => {
      const [eroeffnung, soll, haben, sollJahr, habenJahr] = [r.eroeffnung, r.soll, r.haben, r.soll_jahr, r.haben_jahr].map(Number) as [
        Cents,
        Cents,
        Cents,
        Cents,
        Cents,
      ];
      return {
        contactId: r.contact_id,
        name: r.name ?? (r.konto ? `Personenkonto ${r.konto}` : r.beleg_name || "Ohne Kontakt"),
        konto: r.konto ?? "",
        nummer: r.nummer ?? "",
        eroeffnung,
        soll,
        haben,
        sollJahr,
        habenJahr,
        saldo: eroeffnung + soll - haben,
        posten: posten(r),
      };
    })
    .filter((z) => mitLeeren || z.eroeffnung !== 0 || z.soll !== 0 || z.haben !== 0);
  const dazu = mitLeeren ? await leere(rolle, new Set(zeilen.flatMap((z) => (z.contactId ? [z.contactId] : [])))) : [];
  return {
    art,
    sammelkonto: ACCOUNTS[kontenrahmen][art === "kunden" ? "forderungen" : "verbindlichkeiten"],
    zeilen: [...zeilen, ...dazu].sort((a, b) => a.name.localeCompare(b.name, "de") || a.konto.localeCompare(b.konto)),
  };
}

export async function personensaldenDatei(art: PersonenArt, range: LedgerRange, mitLeeren: boolean, format: "csv" | "pdf", heute: string) {
  const { name: firma } = await loadCompany();
  const { zeilen, sammelkonto } = await personensalden(art, range, heute, mitLeeren);
  const csv = format === "csv";
  const betrag = (cents: Cents) => (cents === 0 && !csv ? "" : cents);
  const summe = (feld: "eroeffnung" | "soll" | "haben" | "sollJahr" | "habenJahr" | "saldo") => zeilen.reduce((s, z) => s + z[feld], 0);
  const zahl = (titel: string) => ({ titel, rechts: true, breite: "7em" as const });
  const seite = { titel: csv ? "S/H" : "", breite: "1.5em" as const };
  const titel = `Saldenliste ${PERSONEN_TITEL[art]}`;
  const bericht: Bericht = {
    titel,
    firma,
    quer: true,
    kopf: [...zeitraumKopf(range, heute), ["Sammelkonto", sammelkonto]],
    tabellen: [
      {
        spalten: [
          { titel: "Konto", breite: "4em" },
          { titel: "Nummer", breite: "6em" },
          { titel: "Name" },
          zahl("Eröffnung"),
          seite,
          zahl("Soll"),
          zahl("Haben"),
          zahl("Soll kumuliert"),
          zahl("Haben kumuliert"),
          zahl("Saldo"),
          seite,
        ],
        zeilen: [
          ...zeilen.map((z) => ({
            zellen: [
              z.konto,
              z.nummer,
              z.name,
              ...(z.eroeffnung === 0 && !csv ? ["", ""] : saldoZellen(z.eroeffnung)),
              ...[z.soll, z.haben, z.sollJahr, z.habenJahr].map(betrag),
              ...saldoZellen(z.saldo),
            ],
          })),
          {
            zellen: [
              "",
              "",
              "Summe",
              Math.abs(summe("eroeffnung")),
              saldoSeite(summe("eroeffnung")),
              summe("soll"),
              summe("haben"),
              summe("sollJahr"),
              summe("habenJahr"),
              ...saldoZellen(summe("saldo")),
            ],
            art: "summe" as const,
          },
        ],
        leer: `Keine Buchungen mit ${art === "kunden" ? "Kunden" : "Lieferanten"} bis zum Ende des Zeitraums.`,
      },
    ],
    hinweise: ["S = Soll, H = Haben. Die Eröffnung zählt alle früheren Jahre, kumuliert zählt ab Jahresbeginn."],
  };
  const filename = zeitraumDateiname(titel.replace(" ", "-"), range, firma, format);
  return csv ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: buildBerichtPdf(bericht, heute), filename };
}
