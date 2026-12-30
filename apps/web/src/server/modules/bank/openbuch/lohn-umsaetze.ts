import { type SQL, sql } from "drizzle-orm";

/*
 * Umsätze zum Lohn: Wer bekommt wie viel, steht in Empfänger, Betrag und Zweck. Ohne das Recht für Lohn erfährt es niemand, nicht
 * über Benachrichtigungen und nicht über Listen für andere Programme. Erkannt an der Zuordnung, an Überweisungen aus OpenBuch, an
 * IBAN oder Namen eines Mitarbeiters und am Text; im Zweifel zählt ein Umsatz dazu. Beide Bedingungen gelten für `bank_transactions`.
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
  ].reduce<SQL>((bisher, [von, zu]) => sql`replace(${bisher}, ${von}, ${zu})`, sql`lower(${text})`);
const ohneLuecken = (text: SQL) => sql`regexp_replace(${text}, '\\s+', ' ', 'g')`;

const [AE, OE, UE] = ["(ä|Ä|ae)", "(ö|Ö|oe)", "(ü|Ü|ue)"];
/** Danach kommt kein Buchstabe mehr, aber gern eine Ziffer: „Gehalt12/2026“ */
const ENDE = "(?![[:alpha:]])";
const ZAHLUNG = `((ab|aus|fort|nach|rest|teil|voraus)?(zahlung(en)?|rechnung(en)?)|${UE}berweisung(en)?|gutschrift|vorschu(ss|ß)|abschlag|rest|anteil|differenz|lauf)`;
/** Am Wortende: Monatsgehalt, Nettolohn, Gehaltszahlung. Nicht Lohnunternehmen, Belohnung, gehalten und nicht Iserlohn oder Stadtlohn */
const LOHNWORTE = [
  `(?<!iser)(?<!stadt)(lohn(e?s)?|l${OE}hnen?|gehalt(e?s)?|geh${AE}ltern?)${ZAHLUNG}?${ENDE}`,
  `(arbeits|ausbildungs|brutto|monats|netto|urlaubs)entgelte?s?${ZAHLUNG}?${ENDE}`,
  // „Entgelt“ allein nimmt auch die Bank für ihre Gebühren
  String.raw`\mentgelt(abrechnung|fortzahlung|nachzahlung|zahlung)?${ENDE}(?!.*(konto|buchung|karte|depot))`,
  `verg${UE}tung(en|s)?${ZAHLUNG}?${ENDE}`,
  String.raw`\m(alters|dienst|gehalts|monats|netto|ruhe|sach|versorgungs)?bez${UE}gen?${ENDE}`,
  String.raw`\m(weihnachts|urlaubs|ruhe|kurzarbeiter|mutterschafts)geld`,
  `(urlaubsabgeltung|sonderzahlung|tantieme|abfindung|gratifikation|betriebsrente)`,
  `(jahres|leistungs|mitarbeiter|treue|inflationsausgleichs)pr${AE}mie`,
  `(pf${AE}ndung|drittschuldner|verm${OE}genswirksam|verm${OE}gensbildung)`,
  String.raw`\m(aushilfen?|mini-?job[[:alpha:]]*|midi-?job[[:alpha:]]*|salary|salaries|wages|payroll)${ENDE}`,
].join("|");
/** Zahlungsarten der Bank (ISO 20022) und Abkürzungen, nur in Großbuchstaben */
const LOHNKUERZEL = String.raw`\m(SALA|PAYR|BONU|CBFF|VWL)${ENDE}|\mVL[ ./-]*\d`;
const ABGABENWORTE = [
  `lohnst(euern?(an|nach)?(meldung|zahlung)?)?${ENDE}`,
  "sozialversicherung",
  String.raw`\msv[ -]?beitr(ag|${AE}g)`,
  "beitragsnachweis",
  String.raw`betriebs-?(nr\.?|nummer) *\d{8}`,
  String.raw`\mumlagen? *u[123]\M`,
].join("|");
const ABGABENKUERZEL = String.raw`\m(LST|LSt|L\.St\.|BBNR)${ENDE}`;
const KASSEN = String.raw`krankenkasse|gesundheitskasse|minijob-?zentrale|\m(aok|barmer|bkk|dak|hek|hkk|ikk|kkh|knappschaft)\M`;
/** Was die Bank zurückgibt, kommt als Eingang wieder. Eine „Vergütung“, die sonst eingeht, ist meist eine bezahlte Rechnung */
const ZURUECK = String.raw`r${UE}ck(belastung|buchung|gabe|lastschrift|${UE}berweisung|zahlung)|\m(return|reject|retoure)\M`;

const zuordnung = (arten: SQL) => sql`exists (select 1 from allocations z where z.transaction_id = ${t}.id and z.reverses_id is null and ${arten}
  and not exists (select 1 from allocations r where r.reverses_id = z.id))`;
const angaben = sql`concat_ws(' ', ${t}.type, ${t}.purpose)`;
const nennt = (worte: string, kuerzel: string) => sql`((${t}.amount < 0 or ${angaben} ~* ${ZURUECK}) and (${angaben} ~* ${worte} or ${angaben} ~ ${kuerzel}))`;
/** Die Überweisung selbst, an ihrer Referenz oder an der IBAN; `p` hat end_to_end_id und creditor_iban */
const ueberwiesen = (anIban: SQL) => sql`(p.end_to_end_id = ${t}.end_to_end_id or position(p.end_to_end_id in ${t}.purpose) > 0
  or (${anIban} and ${iban(sql`p.creditor_iban`)} = ${iban(sql`${t}.counterparty_iban`)}))`;
/** Bucht die Bank eine ganze Datei in einer Summe, nennt sie weder Namen noch Zweck, nur den Betrag */
const alsSumme = (posten: SQL) => sql`exists (select 1 from sepa_transfers d where d.bank_account_id = ${t}.bank_account_id and ${t}.amount < 0
  and ${t}.booking_date between (d.created_at at time zone 'Europe/Berlin')::date - 1 and d.execution_date + 10
  and exists (select 1 from ${posten} p where p.transfer_id = d.id)
  and (d.control_sum = - ${t}.amount or - ${t}.amount in (
    select sum(o.betrag) from openbuch_ueberweisung_posten o where o.transfer_id = d.id group by o.ausfuehrung having bool_or(o.art = 'lohn'))))`;

const wer = ohneLuecken(glatt(sql`concat_ws(' ', ${t}.counterparty_name, ${t}.purpose)`));
const name = (a: string, b: string) => sql`position(${ohneLuecken(glatt(sql`${sql.raw(a)} || ' ' || ${sql.raw(b)}`))} in ${wer}) > 0`;

/** Zahlungen an Mitarbeiter und für sie: Lohn, Vorschuss, Pfändung, vermögenswirksame Leistungen */
export const lohnUmsatz = sql<boolean>`(
  ${zuordnung(sql`(z.kind in ('lohn', 'vermoegensbildung', 'lohnEinbehalt', 'lohnVorschuss') or z.category = 'loehneDirekt')`)}
  or exists (select 1 from sepa_payslip_items p where ${ueberwiesen(sql`true`)})
  or ${alsSumme(sql`sepa_payslip_items`)}
  or exists (select 1 from employees m where (m.iban <> '' and ${iban(sql`m.iban`)} = ${iban(sql`${t}.counterparty_iban`)})
    or ${name("m.vorname", "m.nachname")} or ${name("m.nachname", "m.vorname")})
  or (${nennt(LOHNWORTE, LOHNKUERZEL)} and ${t}.counterparty_name !~* ${KASSEN}))`;

/** Beiträge an Krankenkassen und Lohnsteuer: Mit einem oder zwei Mitarbeitern lässt sich ihr Lohn daraus ablesen */
export const lohnabgabenUmsatz = sql<boolean>`(
  ${zuordnung(sql`z.kind in ('lohnsteuer', 'sozialversicherung', 'aagErstattung')`)}
  or exists (select 1 from openbuch_sepa_abgaben p where ${ueberwiesen(sql`p.creditor_name !~* 'finanz(amt|kasse)|steuer'`)})
  or ${alsSumme(sql`openbuch_sepa_abgaben`)}
  or exists (select 1 from openbuch_krankenkassen k where k.iban <> '' and ${iban(sql`k.iban`)} = ${iban(sql`${t}.counterparty_iban`)})
  or ${t}.counterparty_name ~* ${KASSEN}
  or ${nennt(ABGABENWORTE, ABGABENKUERZEL)})`;
