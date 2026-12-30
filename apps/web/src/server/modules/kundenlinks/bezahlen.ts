import { addDays, germanDay, onlineHindernis, type OnlineRechnung } from "@haben/core";
import type { InvoiceDocument } from "@haben/dokumente";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { invoiceExtras } from "../../db/openbuch/belegangaben.ts";
import { invoicePaymentOptions, paymentProviders, paymentRequests, paymentSettings } from "../../db/openbuch/online-zahlung.ts";
import { loadPortalSettings, portalOrigin } from "./einstellungen.ts";
import { gedruckterLink } from "./links.ts";

/*
 * Ob eine Rechnung über ihren Kundenlink bezahlt werden kann: Vorgabe, eigene Wahl je Rechnung und der QR-Code auf dem Blatt.
 * Liegt hier und nicht in online-zahlung, weil Festschreiben, Versand und Mahnen darunter es wissen müssen.
 */

export type PaymentSettings = Pick<typeof paymentSettings.$inferSelect, "byDefault" | "printCode">;

export const paymentSettingsSchema = z.object({ byDefault: z.boolean(), printCode: z.boolean() });

export async function loadPaymentSettings(q: Db | Tx = db): Promise<PaymentSettings> {
  const [row] = await q.select({ byDefault: paymentSettings.byDefault, printCode: paymentSettings.printCode }).from(paymentSettings);
  return row ?? { byDefault: true, printCode: false };
}

export async function savePaymentSettings(actor: string, input: z.input<typeof paymentSettingsSchema>): Promise<PaymentSettings> {
  const settings = paymentSettingsSchema.parse(input);
  await withActor(actor, (tx) =>
    tx
      .insert(paymentSettings)
      .values({ id: 1, ...settings })
      .onConflictDoUpdate({ target: paymentSettings.id, set: { ...settings, updatedAt: sql`now()` } }),
  );
  return settings;
}

/** Ob das Kundenportal an ist und mindestens ein Anbieter verbunden */
export async function onlineZahlungEingerichtet(q: Db | Tx = db): Promise<boolean> {
  const [settings, anbieter] = await Promise.all([loadPortalSettings(q), q.select({ provider: paymentProviders.provider }).from(paymentProviders).limit(1)]);
  return settings.active && anbieter.length > 0;
}

/** Eigene Wahl an der Rechnung, sonst die Vorgabe */
export async function onlineErlaubt(invoiceId: string, q: Db | Tx = db): Promise<boolean> {
  const t = invoicePaymentOptions;
  const [wahl] = await q.select({ enabled: t.enabled }).from(t).where(eq(t.invoiceId, invoiceId));
  return wahl?.enabled ?? (await loadPaymentSettings(q)).byDefault;
}

export async function setOnlineErlaubt(actor: string, invoiceId: string, enabled: boolean): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(invoicePaymentOptions)
      .values({ invoiceId, enabled })
      .onConflictDoUpdate({ target: invoicePaymentOptions.invoiceId, set: { enabled, updatedAt: sql`now()` } }),
  );
}

interface Blatt extends Pick<OnlineRechnung, "kind" | "paymentMethod" | "currency" | "gross"> {
  id: string;
  factoring: unknown;
  dueDate: string;
  contactId: string | null;
}

/** Ob der Kunde diese Rechnung nach dem Festschreiben online bezahlen kann, für QR-Code und E-Mail */
export async function onlineVorgesehen(blatt: Blatt, q: Db | Tx = db): Promise<boolean> {
  const [extras] = await q.select({ einbehalt: invoiceExtras.retentionAmount }).from(invoiceExtras).where(eq(invoiceExtras.id, blatt.id));
  const einbehalt = extras?.einbehalt ?? 0;
  if (onlineHindernis({ ...blatt, storniert: false, abgetreten: blatt.factoring !== null, offen: blatt.gross, einbehalt })) return false;
  return (await onlineZahlungEingerichtet(q)) && (await onlineErlaubt(blatt.id, q));
}

async function druckt(blatt: Blatt, q: Db | Tx): Promise<boolean> {
  if (!(await loadPaymentSettings(q)).printCode || !(await onlineVorgesehen(blatt, q))) return false;
  // Der QR-Code eines Kundenlinks geht nur über https (zahlungslinkAdresse in packages/core)
  return portalOrigin(await loadPortalSettings(q)).startsWith("https://");
}

type Zahllink = Pick<InvoiceDocument, "paymentLink">;

/**
 * Link zum Bezahlen für den QR-Code beim Festschreiben, statt des festen Zahlungslinks aus den Firmendaten. Leer, wenn die
 * Rechnung sich nicht online bezahlen lässt oder dem Kunden Postleitzahl und E-Mail-Adresse fehlen, die den Link schützen.
 */
export async function zahllinkFuerBlatt(
  tx: Tx,
  blatt: Blatt,
  kunde: { number: string; buyer: { plz?: string; email?: string } },
): Promise<{ link: Zahllink; speichern: (tx: Tx) => Promise<void> }> {
  const neu = (await druckt(blatt, tx)) ? await gedruckterLink(tx, blatt.id, { ...kunde, contactId: blatt.contactId, noetigBis: blatt.dueDate }) : null;
  return neu ? { link: { paymentLink: { vorlage: neu.url, text: "" } }, speichern: neu.speichern } : { link: {}, speichern: async () => {} };
}

/** Auf dem Entwurf steht an der Stelle nur ein Platzhalter; ein Link entsteht erst beim Festschreiben */
export const zahllinkImEntwurf = async (blatt: Blatt, q: Db | Tx = db): Promise<Zahllink> =>
  (await druckt(blatt, q)) ? { paymentLink: { vorlage: "https://entwurf.invalid/", text: "" } } : {};

/** So lange dauert eine SEPA-Lastschrift beim Zahlungsdienstleister höchstens etwa */
const LASTSCHRIFT_TAGE = 14;

/**
 * Rechnungen mit einer Online-Zahlung, die unterwegs oder eingegangen, aber noch nicht zugeordnet ist, mit dem Tag, bis zu dem
 * nicht gemahnt wird. Eine nur begonnene Zahlung zählt nicht. Eine eingegangene hält das Mahnen auf, bis sie zugeordnet,
 * erstattet oder vom Nutzer so markiert ist; ihr Tag ist deshalb immer der heutige.
 */
export async function laufendeOnlineZahlungen(invoiceIds: string[], today: string, q: Db | Tx = db): Promise<Map<string, { until: string; reason: string }>> {
  if (invoiceIds.length === 0) return new Map();
  const t = paymentRequests;
  const rows = await q
    .select({ invoiceId: t.invoiceId, status: t.status, begonnen: t.createdAt })
    .from(t)
    .where(and(inArray(t.invoiceId, invoiceIds), or(eq(t.status, "in_bearbeitung"), and(eq(t.status, "bezahlt"), isNull(t.cleared)))))
    // Die eingegangene zuletzt: Sie gewinnt in der Map
    .orderBy(desc(t.status));
  const holds = rows.map(({ invoiceId, status, begonnen }): [string, { until: string; reason: string }] => [
    invoiceId,
    status === "bezahlt"
      ? { until: today, reason: "Online bezahlt, noch nicht gebucht" }
      : { until: addDays(germanDay(begonnen), LASTSCHRIFT_TAGE), reason: "Online-Zahlung in Bearbeitung" },
  ]);
  return new Map(holds.filter(([, { until }]) => until >= today));
}
