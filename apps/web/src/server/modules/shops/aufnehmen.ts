import { formatEuro } from "@haben/core";
import type { ShopBestellung, ShopErstattung } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { type ShopDaten, shopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { betraegeJeSatz } from "./einordnung.ts";
import { type Shop, SHOP_ACTOR, type Vorgang, vorgangSetzen } from "./vorgang.ts";

/*
 * Merkt sich, was der Shop liefert: bezahlte Bestellungen ab dem Startdatum und ihre Erstattungen. Jede Bestellung kommt bei jeder Änderung
 * wieder; ein gebuchter Vorgang bleibt, wie er ist.
 */

export const VOR_START = "Die Bestellung liegt vor dem Startdatum und ist nicht in OpenBuch. Mindere die Einnahme von Hand, wenn sie bei dir gebucht ist.";

async function vorhandener(tx: Tx, shopId: string, art: Vorgang["art"], externId: string): Promise<Vorgang | undefined> {
  const t = shopVorgaenge;
  const [zeile] = await tx
    .select()
    .from(t)
    .where(and(eq(t.shopId, shopId), eq(t.art, art), eq(t.externId, externId)))
    .for("update");
  return zeile;
}

async function datenSpeichern(tx: Tx, vorgangId: string, daten: ShopDaten): Promise<void> {
  await tx.insert(shopDaten).values({ vorgangId, daten }).onConflictDoUpdate({ target: shopDaten.vorgangId, set: { daten } });
}

const gleich = (a: ShopDaten | undefined, b: ShopDaten): boolean => {
  const ohneStand = (d: ShopDaten) => JSON.stringify(d.art === "bestellung" ? { ...d.bestellung, geaendertAm: "" } : d);
  return a !== undefined && ohneStand(a) === ohneStand(b);
};

async function bestellungMerken(tx: Tx, shop: Shop, b: ShopBestellung): Promise<void> {
  const daten: ShopDaten = { art: "bestellung", bestellung: b };
  const werte = { nummer: b.nummer, tag: b.bezahltAm!, brutto: b.brutto, waehrung: b.waehrung, land: (b.lieferung ?? b.rechnung).land };
  const alt = await vorhandener(tx, shop.id, "bestellung", b.id);
  if (!alt) {
    const [neu] = await tx
      .insert(shopVorgaenge)
      .values({ ...werte, shopId: shop.id, art: "bestellung", externId: b.id, bestellung: b.id })
      .returning({ id: shopVorgaenge.id });
    return datenSpeichern(tx, neu!.id, daten);
  }
  if (alt.status === "uebergangen") return;
  if (alt.status === "gebucht") {
    if (alt.brutto !== b.brutto)
      await vorgangSetzen(tx, alt.id, {
        grund: `Der Shop nennt jetzt ${formatEuro(b.brutto)}, übernommen sind ${formatEuro(alt.brutto)}. Berichtige den Beleg von Hand.`,
      });
    return;
  }
  const [bisher] = await tx.select({ daten: shopDaten.daten }).from(shopDaten).where(eq(shopDaten.vorgangId, alt.id));
  if (gleich(bisher?.daten, daten)) return;
  await datenSpeichern(tx, alt.id, daten);
  await tx.update(shopVorgaenge).set(werte).where(eq(shopVorgaenge.id, alt.id));
  // Geändert, seit es zu klären war: noch einmal versuchen
  if (alt.status === "klaeren") await vorgangSetzen(tx, alt.id, { status: "offen", grund: "" });
}

async function erstattungMerken(tx: Tx, shop: Shop, b: ShopBestellung, e: ShopErstattung, vorStart: boolean): Promise<void> {
  if (await vorhandener(tx, shop.id, "erstattung", e.id)) return;
  const [neu] = await tx
    .insert(shopVorgaenge)
    .values({
      shopId: shop.id,
      art: "erstattung",
      externId: e.id,
      bestellung: b.id,
      nummer: b.nummer,
      tag: e.datum,
      brutto: -e.brutto,
      waehrung: b.waehrung,
      land: (b.lieferung ?? b.rechnung).land,
      ...(vorStart ? { status: "klaeren", grund: VOR_START } : {}),
    })
    .returning({ id: shopVorgaenge.id });
  await datenSpeichern(tx, neu!.id, { art: "erstattung", erstattung: e, bestellungBrutto: b.brutto, saetze: betraegeJeSatz(b) });
}

/** Testbestellungen, unbezahlte und kostenlose bleiben im Shop; eine unbezahlte kommt wieder, sobald sie bezahlt ist */
export async function bestellungAufnehmen(shop: Shop, b: ShopBestellung): Promise<void> {
  if (b.test || b.bezahltAm === null || b.brutto === 0) return;
  const vorStart = b.bezahltAm < shop.ab;
  await withActor(SHOP_ACTOR, async (tx) => {
    if (!vorStart) await bestellungMerken(tx, shop, b);
    for (const e of b.erstattungen) if (e.brutto > 0 && e.datum >= shop.ab) await erstattungMerken(tx, shop, b, e, vorStart);
  });
}
