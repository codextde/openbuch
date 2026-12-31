import { type SQL, sql } from "drizzle-orm";
import { sichtDerAnfrage } from "../../../rechte/sicht.ts";

/*
 * Umsätze zum Lohn: Wer bekommt wie viel, steht in Empfänger, Betrag und Zweck. Ohne das Recht für Lohn erfährt es niemand, nicht
 * über Benachrichtigungen und nicht über die Umsatzlisten der REST-API und des KI-Assistenten. Erkannt an der Zuordnung, an
 * Überweisungen aus OpenBuch, an IBAN oder Namen eines Mitarbeiters und am Text; im Zweifel zählt ein Umsatz dazu. Beide
 * Bedingungen gelten für `bank_transactions` und sind nie null. Mit `in` statt `exists` liest Postgres jede Tabelle einmal, nicht
 * je Umsatz.
 */

const t = sql.raw("bank_transactions");
const iban = (spalte: SQL) => sql`upper(replace(coalesce(${spalte}, ''), ' ', ''))`;
/** Banken schreiben Namen oft ohne Umlaute und ohne Komma */
const glatt = (text: SQL) =>
  [
    ["Ä", "ae"],
    ["ä", "ae"],
    ["Ö", "oe"],
    ["ö", "oe"],
    ["Ü", "ue"],
    ["ü", "ue"],
    ["ß", "ss"],
    [",", " "],
    ["  ", " "],
  ].reduce<SQL>((bisher, [von, zu]) => sql`replace(${bisher}, ${von}, ${zu})`, sql`lower(${text})`);

/*
 * Die Muster gelten für Text in Kleinbuchstaben ohne Umlaute (glatt), die Kürzel für den Text der Bank. Nach ENDE kommt kein
 * Buchstabe mehr, aber gern eine Ziffer: „Gehalt12/2026“
 */
const ENDE = "(?![[:alpha:]])";
const ZAHLUNG = "((ab|aus|fort|nach|rest|teil|voraus)?(zahlung(en)?|rechnung(en)?)|ueberweisung(en)?|gutschrift|vorschuss|abschlag|rest|anteil|differenz|lauf)";
/** Am Wortende: Monatsgehalt, Nettolohn, Gehaltszahlung. Nicht Lohnunternehmen, Belohnung, gehalten und nicht Iserlohn oder Stadtlohn */
const LOHNWORTE = [
  `(?<!iser)(?<!stadt)(lohn(e?s)?|loehnen?|gehalt(e?s)?|gehaeltern?)${ZAHLUNG}?${ENDE}`,
  `(arbeits|ausbildungs|brutto|monats|netto|urlaubs)entgelte?s?${ZAHLUNG}?${ENDE}`,
  // „Entgelt“ allein nimmt auch die Bank für ihre Gebühren
  String.raw`\mentgelt(abrechnung|fortzahlung|nachzahlung|zahlung)?${ENDE}(?!.*(konto|buchung|karte|depot))`,
  `verguetung(en|s)?${ZAHLUNG}?${ENDE}`,
  String.raw`\m(alters|dienst|gehalts|monats|netto|ruhe|sach|versorgungs)?bezuegen?${ENDE}`,
  String.raw`\m(weihnachts|urlaubs|ruhe|kurzarbeiter|mutterschafts)geld`,
  "(urlaubsabgeltung|sonderzahlung|tantieme|abfindung|gratifikation|betriebsrente)",
  "(jahres|leistungs|mitarbeiter|treue|inflationsausgleichs)praemie",
  "(pfaendung|drittschuldner|vermoegenswirksam|vermoegensbildung)",
  String.raw`\m(aushilfen?|mini-?job[[:alpha:]]*|midi-?job[[:alpha:]]*|salary|salaries|wages|payroll)${ENDE}`,
].join("|");
/** Eines davon steht in jedem Treffer. So fallen fast alle Umsätze weg, bevor Postgres die langsamen Muster prüft */
const LOHNSTUECKE =
  "{%lohn%,%loehn%,%gehalt%,%gehaelter%,%entgelt%,%verguetung%,%bezueg%,%geld%,%abgeltung%,%sonderzahlung%,%tantieme%,%abfindung%,%gratifikation%,%betriebsrente%,%praemie%,%pfaendung%,%drittschuldner%,%vermoegens%,%aushilf%,%mini%job%,%midi%job%,%salar%,%wages%,%payroll%}";
/** Zahlungsarten der Bank (ISO 20022) und Abkürzungen, nur in Großbuchstaben */
const LOHNKUERZEL = String.raw`\m(SALA|PAYR|BONU|CBFF|VWL)${ENDE}|\mVL[ ./-]*\d`;
const ABGABENWORTE = [
  `lohnst(euern?(an|nach)?(meldung|zahlung)?)?${ENDE}`,
  "sozialversicherung",
  String.raw`\msv[ -]?beitr(ag|aeg)`,
  "beitragsnachweis",
  String.raw`betriebs-?(nr\.?|nummer) *\d{8}`,
  String.raw`\mumlagen? *u[123]\M`,
].join("|");
const ABGABENKUERZEL = String.raw`\m(LST|LSt|L\.St\.|BBNR)${ENDE}`;
const KASSEN = String.raw`krankenkasse|gesundheitskasse|minijob-?zentrale|\m(aok|barmer|bkk|dak|hek|hkk|ikk|kkh|knappschaft)\M`;
/** Was die Bank zurückgibt, kommt als Eingang wieder. Eine „Vergütung“, die sonst eingeht, ist meist eine bezahlte Rechnung */
const ZURUECK = String.raw`rueck(belastung|buchung|gabe|lastschrift|ueberweisung|zahlung)|\m(return|reject|retoure)\M`;

const zuordnung = (arten: SQL) => sql`${t}.id in (select z.transaction_id from allocations z where z.transaction_id is not null and ${arten})`;
const angaben = sql`concat_ws(' ', ${t}.type, ${t}.purpose)`;
const klein = glatt(angaben);
const nennt = (worte: SQL, kuerzel: string) => sql`((${t}.amount < 0 or ${klein} ~ ${ZURUECK}) and (${worte} or ${angaben} ~ ${kuerzel}))`;

/** Eine Überweisung aus OpenBuch, an ihrer Referenz; manche Banken nennen sie nur im Verwendungszweck */
const mitReferenz = (referenzen: SQL) => sql`(coalesce(${t}.end_to_end_id, '') in (${referenzen})
  or coalesce(substring(${t}.purpose from 'HABEN-[0-9A-F]{16}'), '') in (${referenzen}))`;
const anIban = (ibans: SQL) => sql`(coalesce(${t}.counterparty_iban, '') <> '' and ${iban(sql`${t}.counterparty_iban`)} in (${ibans}))`;
/** Bucht die Bank eine ganze Datei in einer Summe, nennt sie weder Namen noch Zweck, nur den Betrag; `dateien` sind deren Ids */
const alsSumme = (dateien: SQL) => {
  const summen = sql`(select d.id, d.bank_account_id, d.control_sum::bigint as summe from sepa_transfers d where d.id in (${dateien})
    union all select d.id, d.bank_account_id, sum(o.betrag)::bigint from openbuch_ueberweisung_posten o join sepa_transfers d on d.id = o.transfer_id
      where d.id in (${dateien}) group by d.id, o.ausfuehrung having bool_or(o.art = 'lohn' or o.lohn))`;
  // Erst Konto und Betrag, die Postgres einmal liest; der Zeitraum nur bei denen, die passen
  return sql`(${t}.amount < 0 and (${t}.bank_account_id, (- ${t}.amount)::bigint) in (select s.bank_account_id, s.summe from ${summen} s)
    and exists (select 1 from ${summen} s join sepa_transfers d on d.id = s.id where s.bank_account_id = ${t}.bank_account_id and s.summe = - ${t}.amount
      and ${t}.booking_date between (d.created_at at time zone 'Europe/Berlin')::date - 1 and d.execution_date + 10))`;
};

/** Vor- und Nachname in beiden Reihenfolgen, irgendwo in Empfänger oder Zweck */
const nenntMitarbeiter = sql`${glatt(sql`concat_ws(' ', ${t}.counterparty_name, ${t}.purpose)`)} like any (coalesce((
  select array_agg('%' || ${glatt(sql`n.name`)} || '%')
    from employees m cross join lateral (values (m.vorname || ' ' || m.nachname), (m.nachname || ' ' || m.vorname)) n(name)), '{}'::text[]))`;

/** Überweisungen an Versicherungen, Institute und Gläubiger eines Mitarbeiters (sv-meldungen/abgaben-dritte.ts) */
const anDritte = sql`from openbuch_sepa_abgaben p where p.gegenstand like 'dritte:%'`;

/** Zahlungen an Mitarbeiter und für sie: Lohn, Vorschuss, Pfändung, vermögenswirksame Leistungen */
export const lohnUmsatz = sql<boolean>`(
  ${zuordnung(sql`(z.kind in ('lohn', 'vermoegensbildung', 'lohnEinbehalt', 'lohnVorschuss') or z.category = 'loehneDirekt')`)}
  or ${mitReferenz(sql`select p.end_to_end_id from sepa_payslip_items p union all select p.end_to_end_id from openbuch_ueberweisung_posten p where p.art = 'lohn' or p.lohn
    union all select p.end_to_end_id ${anDritte}`)}
  or ${anIban(sql`select ${iban(sql`m.iban`)} from employees m union all select ${iban(sql`p.creditor_iban`)} from sepa_payslip_items p
    union all select ${iban(sql`p.iban`)} from openbuch_ueberweisung_posten p where p.art = 'lohn' or p.lohn
    union all select ${iban(sql`p.creditor_iban`)} ${anDritte} union all select ${iban(sql`p.iban`)} from openbuch_pfaendungen p`)}
  or ${alsSumme(sql`select p.transfer_id from sepa_payslip_items p union all select p.transfer_id from openbuch_ueberweisung_posten p where p.art = 'lohn' or p.lohn
    union all select p.transfer_id ${anDritte}`)}
  or ${nenntMitarbeiter}
  or (${nennt(sql`(${klein} like any (${LOHNSTUECKE}::text[]) and ${klein} ~ ${LOHNWORTE})`, LOHNKUERZEL)} and ${t}.counterparty_name !~* ${KASSEN}))`;

/** Beiträge an Krankenkassen und Lohnsteuer: Mit einem oder zwei Mitarbeitern lässt sich ihr Lohn daraus ablesen */
export const lohnabgabenUmsatz = sql<boolean>`(
  ${zuordnung(sql`z.kind in ('lohnsteuer', 'sozialversicherung', 'aagErstattung', 'kugErstattung')`)}
  or ${mitReferenz(sql`select p.end_to_end_id from openbuch_sepa_abgaben p`)}
  or ${anIban(sql`select ${iban(sql`p.creditor_iban`)} from openbuch_sepa_abgaben p where p.creditor_name !~* 'finanz(amt|kasse)|steuer'
    union all select ${iban(sql`k.iban`)} from openbuch_krankenkassen k`)}
  or ${alsSumme(sql`select p.transfer_id from openbuch_sepa_abgaben p`)}
  or ${t}.counterparty_name ~* ${KASSEN}
  or ${nennt(sql`${klein} ~ ${ABGABENWORTE}`, ABGABENKUERZEL)})`;

/** Bedingung für Listen, die ein Token liest; mit dem Recht für Lohn keine. Zahlungen an Kassen und Finanzamt bleiben */
export const nurSichtbareUmsaetze = (): SQL[] => (sichtDerAnfrage()("lohn") ? [] : [sql`not ${lohnUmsatz}`]);
