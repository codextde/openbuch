// PayPal-Gebühren ohne Klick auf die Nebenkosten des Geldverkehrs buchen (#3607), je Konto einschaltbar. Ohne
// Umsatzsteuer: Umsätze im Zahlungsverkehr sind steuerfrei (§ 4 Nr. 8 Buchst. d UStG)

import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { bankDuplicateConfirmedSql, bankDuplicatePendingSql, bankNeutralizedSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { allocateIn } from "./allocation.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import type { AutoLauf } from "./auto-meldungen.ts";
import { ohneOffenenKonflikt, unter } from "./auto-umsaetze.ts";
import { inBuendeln } from "./openbuch/buendel.ts";
import { pruefeGemeinsam } from "./openbuch/wartet-auf-beleg.ts";
import { lockTransactions } from "./payment-booking.ts";

/**
 * PayPal-Konten, auf denen die Automatik bucht: eingeschaltet, weder stillgelegt noch ausgeschlossen (#2864), wie bei den
 * Rechnungen (auto-zuordnung.ts). Ein Privatkonto hat die Einstellung nie (Check an bank_accounts).
 */
const mitAutomatik = and(
  eq(schema.bankAccounts.autoFeeBookingEnabled, true),
  eq(schema.bankAccounts.provider, "paypal"),
  isNull(schema.bankAccounts.closedOn),
  isNull(schema.bankAccounts.excludedAt),
);

/**
 * Offene, nie zugeordnete Gebühren der PayPal-Konten mit eingeschalteter Automatik. Nur das Gebührenfeld einer
 * Transaktion aus dem Abruf (Komponente `fee` des Importvertrags): PayPal nennt es selbst als Gebühr. Eigenständige
 * Gebührenzeilen (Komponente `main`, etwa eine Monats- oder Konfliktgebühr) bleiben offen, ebenso Umsätze, die nur aus
 * einer Datei stammen, und solche, zu denen eine geänderte Lieferung noch zu klären ist. Wer eine Zuordnung aufhebt, hat
 * entschieden: Die Gebühr wird nicht wieder gebucht.
 */
async function offeneGebuehren() {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const m = schema.importMovements;
  const q = schema.importSources;
  return db
    .select({ id: t.id, bookingDate: t.bookingDate, counterpartyName: t.counterpartyName })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .innerJoin(m, and(eq(m.transactionId, t.id), eq(m.component, "fee")))
    .innerJoin(q, and(eq(q.id, m.sourceId), eq(q.provider, "paypal")))
    .where(
      and(
        mitAutomatik,
        sql`not ${bankNeutralizedSql} and not ${bankDuplicateConfirmedSql} and not (${bankDuplicatePendingSql})`,
        notExists(db.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.transactionId, t.id))),
        ohneOffenenKonflikt(t.id),
      ),
    )
    .orderBy(asc(t.bookingDate), asc(t.id));
}

/**
 * Bucht die Umsätze ganz wie „Gebühren“ im Abgleich, in einer Transaktion, und gibt ihre Zahl zurück; ohne die, die inzwischen
 * zugeordnet sind oder deren Konto die Automatik nicht mehr hat. Von Hand geht eine Gebühr auch auf dem privaten Konto
 * (aufKontoBuchbar), die Buchung selbst hielte also nichts auf. Die Sperre an den Konten, vor der an den Umsätzen wie beim
 * Import, hält es bis zur Buchung so.
 */
function gebuehrenBuchenIn(transactionIds: readonly string[]): Promise<number> {
  return withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    const t = schema.bankTransactions;
    const kontenDerUmsaetze = tx.select({ id: t.bankAccountId }).from(t).where(unter(t.id, transactionIds));
    const konten = await tx
      .select({ id: schema.bankAccounts.id })
      .from(schema.bankAccounts)
      .where(and(inArray(schema.bankAccounts.id, kontenDerUmsaetze), mitAutomatik))
      .orderBy(asc(schema.bankAccounts.id))
      .for("share");
    if (konten.length === 0) return 0;
    await lockTransactions(tx, [...transactionIds]);
    const umsaetze = await tx
      .select({ transactionId: t.id, amount: t.amount })
      .from(t)
      .where(
        and(
          unter(t.id, transactionIds),
          inArray(
            t.bankAccountId,
            konten.map((konto) => konto.id),
          ),
          notExists(tx.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.transactionId, t.id))),
        ),
      )
      .orderBy(asc(t.bookingDate), asc(t.id));
    const gebuehren = umsaetze.map((umsatz) => ({ kind: "gebuehren" as const, ...umsatz }));
    await pruefeGemeinsam(tx, gebuehren);
    for (const gebuehr of gebuehren) await allocateIn(tx, gebuehr);
    return gebuehren.length;
  });
}

const umsatzText = (u: { counterpartyName: string; bookingDate: string }) => `${u.counterpartyName || "ohne Gegenpartei"} vom ${formatDate(u.bookingDate)}`;

/**
 * Bucht jede offene Gebühr, in Bündeln. In einen gemeldeten Zeitraum bucht die Automatik wie bei den Rechnungen nicht; der Umsatz
 * bleibt offen und wird gemeldet.
 */
export async function gebuehrenBuchen(): Promise<AutoLauf> {
  return inBuendeln(await offeneGebuehren(), {
    buche: (buendel) => gebuehrenBuchenIn(buendel.map((u) => u.id)),
    gemeldet: (u) => ({
      umsatzId: u.id,
      text: `Automatische Zuordnung: Die Gebühr ${umsatzText(u)} bleibt offen, ihr Zeitraum ist schon gemeldet (Voranmeldung, Jahreserklärung oder abgeschlossenes Jahr). Buche sie von Hand, wenn sie dorthin gehört.`,
    }),
    gescheitert: async (u, error) => ({
      umsatzId: u.id,
      text: `Automatische Zuordnung (Gebühr ${umsatzText(u)}): ${error instanceof Error ? error.message : "Unbekannter Fehler"}`,
    }),
  });
}
