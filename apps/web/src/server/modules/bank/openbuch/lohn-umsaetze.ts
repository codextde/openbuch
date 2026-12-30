import { type SQL, sql } from "drizzle-orm";
import { sichtDerAnfrage } from "../../../rechte/sicht.ts";

/*
 * Überweisungen an Mitarbeiter in den Umsatzlisten der REST-API und des KI-Assistenten: Sie nennen Person und Gehalt und
 * fehlen darum ohne das Recht für Lohn. Erkannt an der Zuordnung, an der Lohndatei aus OpenBuch, an IBAN oder Namen eines
 * Mitarbeiters oder am Verwendungszweck; im Zweifel fehlt eine Zeile zu viel. Die Zahlungen an Kassen und Finanzamt bleiben.
 */

const t = sql.raw("bank_transactions");
const WORTE = String.raw`\m(lohn|löhne|gehalt|gehälter|lohnzahlung|gehaltszahlung|lohnabrechnung|gehaltsabrechnung)\M`;
const iban = (spalte: SQL) => sql`upper(replace(coalesce(${spalte}, ''), ' ', ''))`;

const lohnUmsatz = sql`(
  exists (select 1 from allocations l where l.transaction_id = ${t}.id
    and (l.kind in ('lohn', 'vermoegensbildung', 'lohnEinbehalt', 'lohnVorschuss') or l.category = 'loehneDirekt'))
  or (${t}.amount < 0 and (
    coalesce(${t}.purpose, '') ~* ${WORTE}
    or exists (select 1 from sepa_payslip_items s where s.end_to_end_id = ${t}.end_to_end_id
      or ${iban(sql`s.creditor_iban`)} = ${iban(sql`${t}.counterparty_iban`)})
    or exists (select 1 from employees e where (e.iban <> '' and ${iban(sql`e.iban`)} = ${iban(sql`${t}.counterparty_iban`)})
      or lower(btrim(${t}.counterparty_name)) in (lower(e.vorname || ' ' || e.nachname), lower(e.nachname || ' ' || e.vorname), lower(e.nachname || ', ' || e.vorname)))
  )))`;

/** Bedingung für Listen, die ein Token liest; mit dem Recht für Lohn keine */
export const nurSichtbareUmsaetze = (): SQL[] => (sichtDerAnfrage()("lohn") ? [] : [sql`not ${lohnUmsatz}`]);
