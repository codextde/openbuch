import type { ShopBestellung } from "@haben/import";
import { eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { type ShopDaten, shopDaten, type shops, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { UserError } from "../../errors.ts";

/* Gemeinsames der Vorgänge eines Shops: Kennungen, Zustand setzen, Leistungstag */

export type Shop = typeof shops.$inferSelect;
export type Vorgang = typeof shopVorgaenge.$inferSelect;
export interface OffenerVorgang {
  vorgang: Vorgang;
  daten: ShopDaten;
}

/** Urheber im Protokoll für die automatische Übernahme */
export const SHOP_ACTOR = "system:webshop";

/** Quelle der Rechnungen dieses Shops; zwei Shops desselben Anbieters zählen ihre Bestellungen beide ab 1 */
export const quelleVon = (shop: Pick<Shop, "id" | "anbieter">): string => `${shop.anbieter}-${shop.id.slice(0, 8)}`;

/** Was sich nur von Hand klären lässt; steht als Grund am Vorgang, auf Wunsch mit dem schon angelegten Entwurf */
export class VorgangProblem extends UserError {
  readonly invoiceId: string | null;
  constructor(message: string, invoiceId: string | null = null) {
    super(message);
    this.invoiceId = invoiceId;
  }
}

/** Tag der Leistung: der frühere von Zahlung und Versand, denn mit der Vorauszahlung entsteht die Steuer (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG) */
export function leistungstag(shop: Pick<Shop, "zeitpunkt">, b: ShopBestellung): string | null {
  if (shop.zeitpunkt === "versand") return b.geliefertAm;
  if (b.bezahltAm === null) return null;
  return b.geliefertAm !== null && b.geliefertAm < b.bezahltAm ? b.geliefertAm : b.bezahltAm;
}

type Aenderung = Partial<Pick<Vorgang, "status" | "grund" | "invoiceId" | "transactionId" | "zahlungFehler" | "freigabe">>;

/** Setzt den Zustand; ein gebuchter oder übergangener Vorgang braucht die Kundendaten nicht mehr */
export async function vorgangSetzen(tx: Tx, id: string, aenderung: Aenderung): Promise<void> {
  await tx
    .update(shopVorgaenge)
    .set({ ...aenderung, geaendertAm: sql`now()` })
    .where(eq(shopVorgaenge.id, id));
  if (aenderung.status === "gebucht" || aenderung.status === "uebergangen") await tx.delete(shopDaten).where(eq(shopDaten.vorgangId, id));
}

export const setzen = (id: string, aenderung: Aenderung): Promise<void> => withActor(SHOP_ACTOR, (tx) => vorgangSetzen(tx, id, aenderung));

export const klaeren = (id: string, grund: string, invoiceId?: string | null): Promise<void> =>
  setzen(id, { status: "klaeren", grund: grund.slice(0, 1000), ...(invoiceId ? { invoiceId } : {}) });
