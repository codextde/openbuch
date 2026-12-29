import { onlineHindernis, type OnlineHindernis, onlineZahlbetrag, type OnlineZahlbetrag, ratenStand, skontoZahlfristen } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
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

type Rechnung = typeof schema.invoices.$inferSelect;

export interface Zahlbar {
  rechnung: Rechnung;
  offen: number;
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
  const [stand, eingerichtet, gewollt] = await Promise.all([
    rechnungsstand(invoiceId, rechnung.contactId),
    onlineZahlungEingerichtet(),
    onlineErlaubt(invoiceId),
  ]);
  if (!stand) return null;
  const { offen } = stand;
  const hindernis = onlineHindernis({ ...rechnung, storniert: Boolean(stand.cancelledBy), abgetreten: rechnung.factoring !== null, offen });
  const erlaubt = eingerichtet && gewollt;
  if (hindernis || !erlaubt) return { rechnung, offen, hindernis, erlaubt, betrag: null };
  const [{ bundesland }, plaene] = await Promise.all([loadCompany(), ratenplaeneFor([invoiceId])]);
  const plan = plaene.get(invoiceId);
  const fristen = skontoZahlfristen(rechnung.skonto, rechnung.issueDate, rechnung.gross, bundesland);
  const betrag = onlineZahlbetrag({ offen, gross: rechnung.gross }, { fristen, raten: plan ? ratenStand(plan, offen) : null }, today());
  return { rechnung, offen, hindernis, erlaubt, betrag };
}
