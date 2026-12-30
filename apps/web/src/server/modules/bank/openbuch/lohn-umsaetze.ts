import { type SQL, sql } from "drizzle-orm";
import { sichtDerAnfrage } from "../../../rechte/sicht.ts";

/*
 * Überweisungen an Mitarbeiter in den Umsatzlisten der REST-API und des KI-Assistenten: Sie nennen Person und Gehalt und
 * fehlen darum ohne das Recht für Lohn. Erkannt an der Zuordnung, an der Überweisung aus OpenBuch, an IBAN oder Namen eines
 * Mitarbeiters oder am Verwendungszweck; im Zweifel fehlt eine Zeile zu viel. Die Zahlungen an Kassen und Finanzamt bleiben.
 */

const t = sql.raw("bank_transactions");
const WORTE = String.raw`\m(lohn|löhne|gehalt|gehälter|lohnzahlung|gehaltszahlung|lohnabrechnung|gehaltsabrechnung)\M`;
const iban = (spalte: SQL) => sql`upper(replace(coalesce(${spalte}, ''), ' ', ''))`;

// Mit `in` statt `exists` liest Postgres jede Tabelle einmal, nicht je Umsatz; leere und fehlende Angaben treffen nie
const lohnUmsatz = sql`(
  ${t}.id in (select l.transaction_id from allocations l where l.transaction_id is not null
    and (l.kind in ('lohn', 'vermoegensbildung', 'lohnEinbehalt', 'lohnVorschuss') or l.category = 'loehneDirekt'))
  or (${t}.amount < 0 and (
    coalesce(${t}.purpose, '') ~* ${WORTE}
    or coalesce(${t}.end_to_end_id, '') in (select s.end_to_end_id from sepa_payslip_items s
      union all select p.end_to_end_id from openbuch_ueberweisung_posten p where p.art = 'lohn' or p.lohn)
    or (coalesce(${t}.counterparty_iban, '') <> '' and ${iban(sql`${t}.counterparty_iban`)} in (select ${iban(sql`e.iban`)} from employees e
      union all select ${iban(sql`s.creditor_iban`)} from sepa_payslip_items s
      union all select ${iban(sql`p.iban`)} from openbuch_ueberweisung_posten p where p.art = 'lohn' or p.lohn))
    or lower(btrim(coalesce(${t}.counterparty_name, ''))) in (select unnest(array[
      lower(e.vorname || ' ' || e.nachname), lower(e.nachname || ' ' || e.vorname), lower(e.nachname || ', ' || e.vorname)]) from employees e)
  )))`;

/** Bedingung für Listen, die ein Token liest; mit dem Recht für Lohn keine */
export const nurSichtbareUmsaetze = (): SQL[] => (sichtDerAnfrage()("lohn") ? [] : [sql`not ${lohnUmsatz}`]);
