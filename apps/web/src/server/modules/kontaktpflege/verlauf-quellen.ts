import { type SQL, sql } from "drizzle-orm";
import { sichtbareAufgaben } from "../../rechte/aufgaben-sicht.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";
import type { VerlaufGruppe } from "../../../openbuch/verlauf/arten.ts";
import { gueltigeFassung } from "../auswertungen/index.ts";

/*
 * Quellen der Zeitleiste: je Art ein SELECT mit denselben Spalten (art, id, tag, zeit, daten). `tag` ist der Tag, zu dem der
 * Eintrag gehört (Rechnungsdatum, Buchungstag, Datum einer Unterlage), `zeit` ordnet innerhalb des Tages. Belege folgen dem
 * Kontakt, zu dem sie heute gehören (haben_openbuch_kontakt); der Vergleich davor lässt die Indizes greifen. Was jemand nicht
 * sehen darf, fehlt schon in der Grundlage und damit in allem, was daran hängt: Zahlungen, Mahnungen, E-Mails, Kommentare.
 */

const zumKontakt = (contactId: string, tabelle: string, spalte = "contact_id") => {
  const [t, s] = [sql.identifier(tabelle), sql.identifier(spalte)];
  return sql`(${t}.${s} = any(array(select id from kette)) or ${t}.id = any(array(select k.id from openbuch_beleg_kontakte k where k.contact_id = ${contactId})))
    and haben_openbuch_kontakt(${t}.id, ${t}.${s}) = ${contactId}`;
};

/** Der Kontakt samt denen, die in ihm aufgingen, und seine Belege; davon gehen alle Quellen aus */
const grundlage = (id: string, wer: Betrachter): SQL => {
  const verkauf = wer.sieht("verkauf");
  return sql`
  kette as (select ${id}::uuid as id union select a.id from openbuch_kontaktangaben a where a.zusammengefuehrt_in = ${id}),
  angebote as materialized (select * from quotes where ${verkauf} and ${zumKontakt(id, "quotes")}),
  auftraege as materialized (select * from order_confirmations where ${verkauf} and ${zumKontakt(id, "order_confirmations")}),
  lieferungen as materialized (select * from delivery_notes where ${verkauf} and ${zumKontakt(id, "delivery_notes")}),
  rechnungen as materialized (select id, kind, status, number, variant, document_type, issue_date, gross, currency, locked_at, created_at
    from invoices where ${verkauf} and ${zumKontakt(id, "invoices")}),
  belege as materialized (select id, status, invoice_number, filename, document_date, gross, currency, uploaded_at, payment
    from documents where ${wer.sieht("belege")} and ${zumKontakt(id, "documents", "supplier_contact_id")}),
  unterlagen as (select * from contact_files where contact_id = ${id}),
  aufgaben as (select * from openbuch_aufgaben where haben_openbuch_aufgabe_kontakt(openbuch_aufgaben) = ${id} and ${sichtbareAufgaben(wer) ?? sql`true`})`;
};

const tagIn = (spalte: string) => sql.raw(`(${spalte} at time zone 'Europe/Berlin')::date`);

const belegeQuelle: SQL = sql`
  select 'angebot' as art, q.id, q.issue_date as tag, coalesce(q.locked_at, q.created_at) as zeit,
    jsonb_build_object('nummer', q.number, 'betrag', q.gross, 'waehrung', q.currency) as daten from angebote q
  union all select 'auftragsbestaetigung', c.id, c.issue_date, c.created_at,
    jsonb_build_object('nummer', c.number, 'betrag', (c.document #>> '{totals,gross}')::bigint, 'waehrung', coalesce(c.document ->> 'currency', 'EUR')) from auftraege c
  union all select 'lieferschein', l.id, l.issue_date, l.created_at, jsonb_build_object('nummer', l.number,
    'storniert', exists (select 1 from delivery_note_cancellations s where s.delivery_note_id = l.id)) from lieferungen l
  union all select 'rechnung', i.id, i.issue_date, coalesce(i.locked_at, i.created_at),
    jsonb_build_object('nummer', i.number, 'betrag', i.gross, 'kind', i.kind, 'variant', i.variant, 'typ', i.document_type) from rechnungen i
  union all select 'mahnung', d.id, d.date, d.created_at,
    jsonb_build_object('stufe', d.level, 'betrag', d.total, 'nummer', i.number, 'rechnung', i.id) from dunnings d join rechnungen i on i.id = d.invoice_id
  union all select 'beleg', b.id, coalesce(b.document_date, ${tagIn("b.uploaded_at")}), b.uploaded_at,
    jsonb_build_object('nummer', nullif(b.invoice_number, ''), 'datei', b.filename, 'betrag', b.gross, 'gebucht', b.status = 'gebucht',
      'storniert', exists (select 1 from document_cancellations s where s.document_id = b.id)) from belege b
  union all select 'archiv', v.id, v.date, v.created_at,
    jsonb_build_object('nummer', v.number, 'typ', v.type, 'betrag', v.gross, 'waehrung', v.currency) from lexoffice_vouchers v
    where v.contact_id = any(array(select id from kette))
      and not exists (select 1 from invoices i where i.lexoffice_voucher_id = v.id) and not exists (select 1 from documents d where d.lexoffice_voucher_id = v.id)
      and ${gueltigeFassung("v")}`;

/** Aufgehobene Zahlungen und ihre Gegenzeilen heben sich auf und fehlen beide */
const gilt = (tabelle: string) => sql.raw(`p.reverses_id is null and not exists (select 1 from ${tabelle} r where r.reverses_id = p.id)`);
const ziel = sql`jsonb_build_object('rechnung', i.id, 'beleg', b.id, 'nummer', coalesce(i.number, nullif(b.invoice_number, ''), b.filename))`;
const zumBeleg = sql`jsonb_build_object('beleg', b.id, 'nummer', coalesce(nullif(b.invoice_number, ''), b.filename))`;

/** Überweisungen, die OpenBuch erzeugt oder an die Bank gegeben hat, und vorbereitete: zu einem Beleg des Kontakts oder an ihn selbst. Nie Lohn */
const ueberweisungen: SQL = sql`
  select 'ueberweisung' as art, p.id, ${tagIn("t.created_at")} as tag, t.created_at as zeit,
    jsonb_build_object('referenz', p.end_to_end_id, 'betrag', p.betrag, 'termin', p.ausfuehrung, 'konto', k.name, 'zweck', p.zweck) || ${zumBeleg} as daten
    from openbuch_ueberweisung_posten p join sepa_transfers t on t.id = p.transfer_id join bank_accounts k on k.id = t.bank_account_id
    left join belege b on b.id = p.document_id left join openbuch_ueberweisungen w on w.id = p.ueberweisung_id
    where p.art in ('beleg', 'frei') and not p.lohn and (b.id is not null or (p.document_id is null and w.contact_id = any(array(select id from kette))))
  union all select 'ueberweisung', p.id, ${tagIn("t.created_at")}, t.created_at,
    jsonb_build_object('referenz', p.end_to_end_id, 'betrag', p.amount, 'termin', t.execution_date, 'konto', k.name) || ${zumBeleg}
    from sepa_transfer_items p join sepa_transfers t on t.id = p.transfer_id join bank_accounts k on k.id = t.bank_account_id join belege b on b.id = p.document_id
    where not exists (select 1 from openbuch_ueberweisung_posten o where o.end_to_end_id = p.end_to_end_id)
  union all select 'ueberweisung', w.id, ${tagIn("w.created_at")}, w.created_at,
    jsonb_build_object('betrag', w.betrag, 'termin', w.faellig, 'zweck', w.zweck) || ${zumBeleg}
    from openbuch_ueberweisungen w left join belege b on b.id = w.document_id
    where w.status = 'vorbereitet' and w.art in ('beleg', 'frei') and not w.lohn
      and (b.id is not null or (w.document_id is null and w.contact_id = any(array(select id from kette))))`;

const zahlungenQuelle: SQL = sql`
  select 'zahlung' as art, p.id, coalesce(p.date, t.booking_date) as tag, p.created_at as zeit,
    jsonb_build_object('betrag', p.amount, 'weg', 'bank', 'konto', k.name, 'lastschrift', p.direct_debit_item_id is not null, 'typ', t.type, 'zweck', t.purpose,
      'referenz', t.bank_reference, 'anbieter', case when k.purpose = 'zahlungsdienstleister' then coalesce(k.provider::text, 'andere') end) || ${ziel} as daten
    from allocations p join bank_transactions t on t.id = p.transaction_id join bank_accounts k on k.id = t.bank_account_id
    left join rechnungen i on i.id = p.invoice_id left join belege b on b.id = p.document_id
    where (i.id is not null or b.id is not null) and ${gilt("allocations")}
  union all select 'zahlung', p.id, p.date, p.created_at, jsonb_build_object('betrag', p.amount, 'weg', 'kasse') || ${ziel}
    from cash_entries p left join rechnungen i on i.id = p.invoice_id left join belege b on b.id = p.document_id
    where (i.id is not null or b.id is not null) and ${gilt("cash_entries")}
  union all select 'zahlung', p.id, p.date, p.created_at, jsonb_build_object('betrag', p.amount, 'weg', p.weg)
    || ${zumBeleg}
    from openbuch_belegzahlungen p join belege b on b.id = p.document_id where p.cash_entry_id is null and ${gilt("openbuch_belegzahlungen")}
  union all select 'ausbuchung', p.id, p.date, p.created_at, jsonb_build_object('betrag', p.amount, 'grund', p.kind) || ${ziel}
    from write_offs p left join rechnungen i on i.id = p.invoice_id left join belege b on b.id = p.document_id
    where (i.id is not null or b.id is not null) and ${gilt("write_offs")}
  union all ${ueberweisungen}`;

/** Auftragsbestätigung, Lieferschein und Entwurf nennt nur der gespeicherte Inhalt; mehrere Mahnungen in einer E-Mail sind ein Eintrag */
const mailsQuelle: SQL = sql`
  select 'mail' as art, m.id, ${tagIn("m.created_at")} as tag, m.created_at as zeit,
    jsonb_build_object('kind', m.kind, 'betreff', m.subject, 'an', m.recipient, 'ok', m.ok, 'fehler', m.error, 'anhaenge', to_jsonb(m.attachments),
      'rechnung', coalesce(m.invoice_id, (select id from rechnungen where id = c.draft_id)),
      'angebot', coalesce(m.quote_id, (select id from angebote where id = c.draft_id)),
      'auftragsbestaetigung', c.order_confirmation_id, 'lieferschein', c.delivery_note_id, 'zusammen', m.zusammen,
      'dateien', (select jsonb_agg(jsonb_build_object('position', f.position, 'name', f.filename, 'herkunft', f.herkunft) order by f.position)
        from openbuch_mail_content_files f where f.mail_id = m.id)) as daten
    from (select l.*, count(*) over (partition by l.kind, coalesce(l.message_id, l.id::text)) as zusammen,
        row_number() over (partition by l.kind, coalesce(l.message_id, l.id::text) order by l.id) as platz
      from mail_log l where l.invoice_id = any(array(select id from rechnungen)) or l.quote_id = any(array(select id from angebote))
        or l.contact_id = any(array(select id from kette)) or l.id = any(array(select c.id from openbuch_mail_contents c
          where c.order_confirmation_id = any(array(select id from auftraege)) or c.delivery_note_id = any(array(select id from lieferungen))
            or c.draft_id = any(array(select id from rechnungen union all select id from angebote))))) m
      left join openbuch_mail_contents c on c.id = m.id
    where m.platz = 1`;

const nummerDesLinks = sql`coalesce(
  (select number from angebote where id = l.quote_id), (select number from auftraege where id = l.order_confirmation_id),
  (select number from lieferungen where id = l.delivery_note_id), (select number from rechnungen where id = coalesce(l.invoice_id, (select d.invoice_id from dunnings d where d.id = l.dunning_id))))`;

const portalQuelle: SQL = sql`
  (select distinct on (l.id, e.type, ${tagIn("e.created_at")}) 'portal' as art, e.id, ${tagIn("e.created_at")} as tag, e.created_at as zeit,
    jsonb_build_object('was', e.type, 'nummer', ${nummerDesLinks}, 'linkart', l.kind,
      'rechnung', coalesce(l.invoice_id, (select d.invoice_id from dunnings d where d.id = l.dunning_id)), 'angebot', l.quote_id,
      'auftragsbestaetigung', l.order_confirmation_id, 'lieferschein', l.delivery_note_id) as daten
    from openbuch_document_link_events e join openbuch_document_links l on l.id = e.link_id
    where e.type in ('geoeffnet', 'heruntergeladen', 'gesperrt') and (l.quote_id = any(array(select id from angebote))
      or l.order_confirmation_id = any(array(select id from auftraege)) or l.delivery_note_id = any(array(select id from lieferungen))
      or l.invoice_id = any(array(select id from rechnungen))
      or l.dunning_id = any(array(select d.id from dunnings d join rechnungen i on i.id = d.invoice_id)))
    order by l.id, e.type, ${tagIn("e.created_at")}, e.created_at)
  union all select 'portal', a.id, ${tagIn("a.created_at")}, a.created_at,
    jsonb_build_object('was', a.answer, 'name', a.name, 'grund', a.reason, 'betrag', a.gross, 'waehrung', a.currency, 'vor_ort', a.channel = 'vor_ort',
      'nummer', q.number, 'angebot', q.id) from openbuch_quote_answers a join angebote q on q.id = a.quote_id
  union all select 'portal', w.id, ${tagIn("w.created_at")}, w.created_at,
    jsonb_build_object('was', 'widerruf', 'name', w.name, 'nummer', q.number, 'angebot', q.id)
    from openbuch_quote_withdrawals w join openbuch_quote_answers a on a.id = w.answer_id join angebote q on q.id = a.quote_id
  union all select 'portal', p.id, ${tagIn("p.paid_at")}, p.paid_at,
    jsonb_build_object('was', 'bezahlt', 'betrag', p.amount, 'zurueck', p.refunded, 'waehrung', p.currency, 'anbieter', p.provider, 'nummer', i.number, 'rechnung', i.id)
    from openbuch_payment_requests p join rechnungen i on i.id = p.invoice_id where p.paid_at is not null`;

/** Name eines Zugangs, auch eines entfernten (zugang-name.ts) */
const person = (spalte: string) =>
  sql.raw(`coalesce((select u.name from "user" u where u.id = ${spalte}),
    (select e.old_value->>'name' from audit_log e where e.table_name = 'user' and e.action = 'DELETE' and e.row_id = ${spalte} order by e.seq desc limit 1))`);

const notizenQuelle: SQL = sql`
  select 'notiz' as art, n.id, ${tagIn("n.created_at")} as tag, n.created_at as zeit,
    jsonb_build_object('text', n.text, 'person', ${person("n.created_by")}, 'quelle', n.source, 'geaendert', n.updated_at,
      'geaendertVon', ${person("n.updated_by")}) as daten from contact_notes n join kette on kette.id = n.contact_id`;

const dateienQuelle: SQL = sql`
  select 'unterlage' as art, f.id, f.date as tag, f.created_at as zeit,
    jsonb_build_object('label', f.label, 'datei', f.filename, 'groesse', f.size, 'typ', f.mime_type, 'person', ${person("f.created_by")}) as daten from unterlagen f`;

const aufgabenQuelle: SQL = sql`
  select 'aufgabe' as art, a.id, ${tagIn("a.erledigt_at")} as tag, a.erledigt_at as zeit,
    jsonb_build_object('titel', a.titel, 'text', a.text, 'person', ${person("a.erledigt_von")}) as daten from aufgaben a where a.erledigt_at is not null`;

const kommentareQuelle: SQL = sql`
  select 'kommentar' as art, k.id, ${tagIn("k.erstellt_at")} as tag, k.erstellt_at as zeit,
    jsonb_build_object('text', k.text, 'person', ${person("k.erstellt_von")}, 'von', k.erstellt_von, 'geaendert', k.geaendert_at,
      'angebot', k.quote_id, 'auftragsbestaetigung', k.order_confirmation_id, 'lieferschein', k.delivery_note_id, 'rechnung', k.invoice_id,
      'beleg', k.document_id, 'unterlage', k.contact_file_id, 'aufgabe', k.aufgabe_id) as daten
    from openbuch_kommentare k where k.quote_id = any(array(select id from angebote)) or k.order_confirmation_id = any(array(select id from auftraege))
      or k.delivery_note_id = any(array(select id from lieferungen)) or k.invoice_id = any(array(select id from rechnungen))
      or k.document_id = any(array(select id from belege)) or k.contact_file_id = any(array(select id from unterlagen))
      or k.aufgabe_id = any(array(select id from aufgaben))`;

const QUELLEN: Record<VerlaufGruppe, SQL> = {
  belege: belegeQuelle,
  zahlungen: zahlungenQuelle,
  mails: mailsQuelle,
  portal: portalQuelle,
  notizen: notizenQuelle,
  aufgaben: aufgabenQuelle,
  dateien: dateienQuelle,
  kommentare: kommentareQuelle,
};

/** Was an keinem Beleg der Grundlage hängt und trotzdem ein Recht braucht */
function erlaubt({ intern, sieht }: Betrachter): SQL {
  const ohne = [
    sieht("buchhaltung") ? null : sql`art <> 'archiv'`,
    sieht("zahlungen") ? null : sql`art <> 'ueberweisung'`,
    intern ? null : sql`gruppe <> 'kommentare'`,
    sieht("verkauf") ? null : sql`(gruppe <> 'mails' or daten ->> 'kind' = 'belegkorrektur')`,
    sieht("belege") ? null : sql`(gruppe <> 'mails' or daten ->> 'kind' <> 'belegkorrektur')`,
  ].filter((bedingung) => bedingung !== null);
  return sql.join([sql`true`, ...ohne], sql` and `);
}

/** Die CTEs der Zeitleiste; `eintraege` hat dazu die Gruppe jedes Eintrags */
export function eintraegeCte(wer: Betrachter, contactId: string, gruppen: readonly VerlaufGruppe[]): SQL {
  const teile = gruppen.map((gruppe) => sql`select ${gruppe}::text as gruppe, x.* from (${QUELLEN[gruppe]}) x`);
  return sql`with ${grundlage(contactId, wer)}, alle as (${sql.join(teile, sql` union all `)}), eintraege as (select * from alle where ${erlaubt(wer)})`;
}
