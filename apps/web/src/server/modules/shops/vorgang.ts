import { RenderProcessError } from "@haben/dokumente";
import type { ShopBestellung } from "@haben/import";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { type ShopDaten, shopDaten, type shops, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { reportInternalError, UserError, userMessage } from "../../errors.ts";

/* Gemeinsames der Vorgänge eines Shops: Kennungen, Zustand setzen, Leistungstag */

export type Shop = typeof shops.$inferSelect;
export type Vorgang = typeof shopVorgaenge.$inferSelect;
export interface OffenerVorgang {
  vorgang: Vorgang;
  daten: ShopDaten;
}

/** Verlängert die Sperre des Laufs; wirft, wenn inzwischen ein anderer den Shop hat */
export type Weiter = () => Promise<void>;

/** Urheber im Protokoll für die automatische Übernahme */
export const SHOP_ACTOR = "system:webshop";

/** Kennung dieses Shops; zwei Shops desselben Anbieters zählen ihre Bestellungen beide ab 1 */
export const kennungVon = (shop: Pick<Shop, "id" | "anbieter">): string => `${shop.anbieter}-${shop.id.slice(0, 8)}`;

/**
 * Quelle seiner Rechnungen. Der führende Unterstrich ist in der REST-API unzulässig (externalReferenceSchema): Sonst gäbe ein Token seinen
 * Entwurf als Bestellung aus, und OpenBuch schriebe ihn fest und verschickte ihn.
 */
export const quelleVon = (shop: Pick<Shop, "id" | "anbieter">): string => `_${kennungVon(shop)}`;

export const GEMELDET = "Der Zeitraum ist schon ans Finanzamt gemeldet. Übernimmst du die Bestellung trotzdem, musst du die Voranmeldung berichtigen.";
export const GEMELDET_ERSTATTUNG =
  "Der Zeitraum, in den die Erstattung fällt, ist schon ans Finanzamt gemeldet. Übernimmst du sie trotzdem, musst du die Voranmeldung berichtigen.";

/** Gutschrift und Rückzahlung über verschiedene Beträge: Nur wer das Geld geschickt hat, weiß, ob es zweimal war */
export const ERSTATTUNG_UNKLAR =
  "Zu dieser Bestellung nennt der Shop mehrere Erstattungen über verschiedene Beträge, als Gutschrift und als Rückzahlung. OpenBuch kann nicht erkennen, ob diese hier dazukommt oder in einer anderen schon steckt. Übernimm sie nur, wenn der Kunde dieses Geld zusätzlich bekommen hat.";

/** Was sich nur von Hand klären lässt; steht als Grund am Vorgang, auf Wunsch mit dem schon angelegten Entwurf */
export class VorgangProblem extends UserError {
  readonly invoiceId: string | null;
  constructor(message: string, invoiceId: string | null = null) {
    super(message);
    this.invoiceId = invoiceId;
  }
}

const ENTWURF_GEAENDERT =
  "Den Entwurf dazu hat jemand von Hand geändert, OpenBuch lässt ihn so. Vergleich ihn mit dem Shop und schreib ihn fest, oder lösch ihn und versuch es noch einmal.";

/** Einen Entwurf, den jemand anders geändert hat, auch ein Programm mit API-Token, ändert, löscht und verschickt OpenBuch nicht */
export async function nurEigenerEntwurf(invoiceId: string): Promise<void> {
  const a = schema.auditLog;
  const [fremd] = await db
    .select({ seq: a.seq })
    .from(a)
    .where(and(eq(a.tableName, "invoices"), eq(a.rowId, invoiceId), sql`${a.actor} is distinct from ${SHOP_ACTOR}`))
    .limit(1);
  if (fremd) throw new VorgangProblem(ENTWURF_GEAENDERT, invoiceId);
}

/** Tag der Leistung: der frühere von Zahlung und Versand, denn mit der Vorauszahlung entsteht die Steuer (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG) */
export function leistungstag(shop: Pick<Shop, "zeitpunkt">, b: ShopBestellung): string | null {
  if (shop.zeitpunkt === "versand") return b.geliefertAm;
  if (b.bezahltAm === null) return null;
  return b.geliefertAm !== null && b.geliefertAm < b.bezahltAm ? b.geliefertAm : b.bezahltAm;
}

export const ganzErstattet = (b: ShopBestellung): boolean => b.erstattungen.reduce((s, e) => s + e.brutto, 0) >= b.brutto;
export const nichtGanzErstattet = (b: ShopBestellung): boolean => b.storniert && !ganzErstattet(b);

type Aenderung = Partial<Pick<Vorgang, "status" | "grund" | "invoiceId" | "transactionId" | "zahlungFehler" | "freigabe" | "trotzMeldung" | "erledigt">>;

/** Setzt den Zustand; ein gebuchter oder übergangener Vorgang braucht die Kundendaten nicht mehr */
export async function vorgangSetzen(tx: Tx, id: string, aenderung: Aenderung): Promise<void> {
  await tx
    .update(shopVorgaenge)
    .set({ ...aenderung, geaendertAm: sql`now()` })
    .where(eq(shopVorgaenge.id, id));
  if (aenderung.status === "gebucht" || aenderung.status === "uebergangen") await tx.delete(shopDaten).where(eq(shopDaten.vorgangId, id));
}

/** Sperrt die Vorgänge bis zum Ende der Transaktion; false, wenn ein anderer Lauf oder ein Mensch einen davon schon erledigt hat */
export async function offeneSperren(tx: Tx, ids: readonly string[]): Promise<boolean> {
  const t = shopVorgaenge;
  const offen = await tx
    .select({ id: t.id })
    .from(t)
    .where(and(inArray(t.id, [...ids]), eq(t.status, "offen")))
    .orderBy(t.id)
    .for("update");
  return offen.length === ids.length;
}

export const setzen = (id: string, aenderung: Aenderung): Promise<void> => withActor(SHOP_ACTOR, (tx) => vorgangSetzen(tx, id, aenderung));

/** Nur, solange er offen ist: Was inzwischen gebucht oder übergangen ist, bleibt es */
export const klaeren = (id: string, grund: string, invoiceId?: string | null): Promise<void> =>
  withActor(SHOP_ACTOR, async (tx) => {
    if (await offeneSperren(tx, [id])) await vorgangSetzen(tx, id, { status: "klaeren", grund: grund.slice(0, 1000), ...(invoiceId ? { invoiceId } : {}) });
  });

/**
 * Hält fest, warum ein Vorgang nicht ging; ein Fehler von OpenBuch selbst bleibt offen, der nächste Lauf versucht es wieder. Dazu gehört
 * das Ende des Render-Prozesses, auch wenn es eine Meldung für den Nutzer hat.
 */
export async function gescheitert(vorgaenge: readonly string[], error: unknown): Promise<string | null> {
  if (error instanceof RenderProcessError) return error.message;
  const meldung = userMessage(error);
  if (meldung === undefined) return reportInternalError("Webshop", error);
  for (const id of vorgaenge) await klaeren(id, meldung, error instanceof VorgangProblem ? error.invoiceId : null);
  return null;
}
