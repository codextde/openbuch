import { einbehaltTeile, onlineHindernis, type OnlineHindernis, onlineZahlbetrag, type OnlineZahlbetrag, ratenStand, skontoZahlfristen } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { paymentRequests } from "../../db/openbuch/online-zahlung.ts";
import { today } from "../../today.ts";
import { onlineErlaubt, onlineZahlungEingerichtet } from "../kundenlinks/index.ts";
import { listInvoices, listInvoicesOfContact, ratenplaeneFor } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/** Was der Kunde zur Rechnung noch schuldet: ihr offener Betrag, gemindert um offene Korrekturen, wie beim Mahnen (dunning.ts, owed) */
export async function rechnungsstand(id: string, contactId: string | null) {
  const heute = today();
  const liste = contactId ? await listInvoicesOfContact(heute, contactId) : await listInvoices(heute, id);
  const rechnung = liste.find((i) => i.id === id);
  if (!rechnung) return null;
  const korrekturen = liste.filter((c) => c.kind === "korrektur" && c.correctsId === id).reduce((summe, c) => summe + c.open, 0);
  return { ...rechnung, offen: rechnung.kind === "rechnung" ? Math.max(rechnung.open + korrekturen, 0) : 0 };
}

export type Rechnungsstand = NonNullable<Awaited<ReturnType<typeof rechnungsstand>>>;

/** Eingegangen, aber noch keinem Umsatz zugeordnet und nicht erstattet */
export const NICHT_ZUGEORDNET = and(eq(paymentRequests.status, "bezahlt"), isNull(paymentRequests.cleared));

/** Eine teilweise Erstattung zählt hier nicht: Ob der Kunde den Betrag noch schuldet, entscheidet der Nutzer, nicht OpenBuch */
async function eingegangen(invoiceId: string): Promise<number> {
  const t = paymentRequests;
  const [row] = await db
    .select({ summe: sql<string>`coalesce(sum(${t.amount} + ${t.discount}), 0)` })
    .from(t)
    .where(and(eq(t.invoiceId, invoiceId), NICHT_ZUGEORDNET));
  return Number(row?.summe);
}

/** Geld aus Bank und Kasse je Rechnung, samt Skonto; eine verrechnete Korrektur und ein Forderungsausfall sind keine Zahlung */
export async function zahlungenAuf(invoiceIds: string[], q: Db | Tx = db): Promise<Map<string, number>> {
  const alle = sql`invoice_id = any(${sql.param(invoiceIds)}::uuid[])`;
  const rows = await q.execute<{ id: string; summe: string }>(sql`
    select invoice_id as id, sum(amount) as summe from (
      select invoice_id, amount from allocations where ${alle}
      union all select invoice_id, amount from cash_entries where ${alle}
      union all select invoice_id, amount from write_offs where ${alle} and kind <> 'forderungsausfall'
    ) z group by 1`);
  return new Map([...rows].map((r) => [r.id, Number(r.summe)]));
}

type Rechnung = typeof schema.invoices.$inferSelect;

export interface Zahlbar {
  rechnung: Rechnung;
  offen: number;
  /** Was davon nach eingegangenen, noch nicht zugeordneten Online-Zahlungen bleibt */
  rest: number;
  hindernis: OnlineHindernis | null;
  /** Ob der Nutzer das Bezahlen eingerichtet und an dieser Rechnung nicht ausgeschaltet hat */
  erlaubt: boolean;
  /** Was der Kunde jetzt online zahlt; null, wenn es nicht geht */
  betrag: OnlineZahlbetrag | null;
}

/** Ob und über welchen Betrag sich eine festgeschriebene Rechnung gerade online bezahlen lässt */
export async function zahlbar(invoiceId: string): Promise<Zahlbar | null> {
  const [rechnung] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  if (rechnung?.status !== "final") return null;
  const [stand, bezahlt, eingerichtet, gewollt] = await Promise.all([
    rechnungsstand(invoiceId, rechnung.contactId),
    eingegangen(invoiceId),
    onlineZahlungEingerichtet(),
    onlineErlaubt(invoiceId),
  ]);
  if (!stand) return null;
  const { offen } = stand;
  const rest = Math.max(offen - bezahlt, 0);
  const plan = (await ratenplaeneFor([invoiceId])).get(invoiceId);
  // Den Sicherheitseinbehalt zahlt der Kunde erst, wenn er fällig ist
  const einbehalt = plan?.einbehalt ? (einbehaltTeile(ratenStand(plan, rest), today()).spaeter?.betrag ?? 0) : 0;
  const hindernis = onlineHindernis({ ...rechnung, storniert: Boolean(stand.cancelledBy), abgetreten: rechnung.factoring !== null, offen: rest, einbehalt });
  const erlaubt = eingerichtet && gewollt;
  if (hindernis || !erlaubt) return { rechnung, offen, rest, hindernis, erlaubt, betrag: null };
  const { bundesland } = await loadCompany();
  const fristen = skontoZahlfristen(rechnung.skonto, rechnung.issueDate, rechnung.gross, bundesland);
  // „Rate 1 von 2“ sagt dem Kunden bei einem Sicherheitseinbehalt nichts
  const raten = plan && !plan.einbehalt ? ratenStand(plan, rest) : null;
  return {
    rechnung,
    offen,
    rest,
    hindernis,
    erlaubt,
    betrag: onlineZahlbetrag({ offen: rest - einbehalt, gross: rechnung.gross }, { fristen, raten }, today()),
  };
}
