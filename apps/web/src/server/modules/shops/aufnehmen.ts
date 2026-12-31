import { isDeepStrictEqual } from "node:util";
import { type Cents, formatEuro } from "@haben/core";
import type { ShopBestellung, ShopErstattung } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { type ShopDaten, shopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { betraegeJeSatz } from "./einordnung.ts";
import { nichtGanzErstattet, type Shop, SHOP_ACTOR, type Vorgang, vorgangSetzen } from "./vorgang.ts";

/*
 * Merkt sich, was der Shop liefert: bezahlte Bestellungen ab dem Startdatum und ihre Erstattungen. Jede Bestellung kommt bei jeder Änderung
 * wieder; ein gebuchter Vorgang bleibt, wie er ist, und bekommt höchstens einen Hinweis.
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

/** Nach dem Inhalt: jsonb behält die Reihenfolge der Felder nicht */
const gleich = (a: ShopDaten | undefined, b: ShopDaten): boolean => {
  const ohneStand = (d: ShopDaten): unknown => JSON.parse(JSON.stringify(d.art === "bestellung" ? { ...d.bestellung, geaendertAm: "" } : d));
  return a !== undefined && isDeepStrictEqual(ohneStand(a), ohneStand(b));
};

const andererBetrag = (jetzt: Cents, gebucht: Cents): string =>
  `Der Shop nennt jetzt ${formatEuro(jetzt)}, übernommen sind ${formatEuro(gebucht)}. Berichtige den Beleg von Hand.`;

/** Was beim Buchen offen bleibt: ein anderer Betrag, oder was der Shop nur andeutet, etwa eine Teilerstattung ohne Betrag */
export const hinweisNachBuchen = (gebucht: Cents, b: ShopBestellung): string => (gebucht === b.brutto ? (b.hinweis ?? "") : andererBetrag(b.brutto, gebucht));

/** Was der Shop seit dem Buchen geändert hat und nur ein Mensch berichtigen kann; leer: nichts */
function abweichung(gebucht: Cents, b: ShopBestellung): string {
  if (nichtGanzErstattet(b))
    return `Die Bestellung ist im Shop storniert, aber nicht ganz erstattet. Übernommen sind ${formatEuro(gebucht)}: Erstatte den Rest im Shop oder berichtige den Beleg von Hand.`;
  if (b.bezahltAm === null) return `Im Shop ist die Bestellung nicht mehr ganz bezahlt, übernommen sind ${formatEuro(gebucht)}. Prüf den Beleg.`;
  return hinweisNachBuchen(gebucht, b);
}

/** Der Shop liefert die zuletzt geänderte Bestellung bei jedem Lauf wieder: Ein abgehakter Hinweis kommt nur mit neuem Inhalt zurück */
async function hinweisSetzen(tx: Tx, alt: Vorgang, b: ShopBestellung): Promise<void> {
  const grund = abweichung(alt.brutto, b);
  if (grund !== alt.grund && (grund === "" || grund !== alt.erledigt)) await vorgangSetzen(tx, alt.id, { grund });
}

async function bestellungMerken(tx: Tx, shop: Shop, b: ShopBestellung, alt: Vorgang | undefined): Promise<void> {
  const daten: ShopDaten = { art: "bestellung", bestellung: b };
  const werte = { nummer: b.nummer, brutto: b.brutto, waehrung: b.waehrung, land: (b.lieferung ?? b.rechnung).land };
  if (!alt) {
    const [neu] = await tx
      .insert(shopVorgaenge)
      .values({ ...werte, tag: b.bezahltAm!, shopId: shop.id, art: "bestellung", externId: b.id, bestellung: b.id })
      .returning({ id: shopVorgaenge.id });
    return datenSpeichern(tx, neu!.id, daten);
  }
  if (alt.status === "uebergangen") return;
  if (alt.status === "gebucht") return hinweisSetzen(tx, alt, b);
  const [bisher] = await tx.select({ daten: shopDaten.daten }).from(shopDaten).where(eq(shopDaten.vorgangId, alt.id));
  if (gleich(bisher?.daten, daten)) return;
  await datenSpeichern(tx, alt.id, daten);
  await tx
    .update(shopVorgaenge)
    .set({ ...werte, tag: b.bezahltAm ?? alt.tag })
    .where(eq(shopVorgaenge.id, alt.id));
  // Geändert, also noch einmal versuchen. Ein Entwurf dazu gilt nicht mehr: Ohne Verweis bringt ihn der nächste Schritt auf den neuen Stand
  await vorgangSetzen(tx, alt.id, { invoiceId: null, ...(alt.status === "klaeren" ? { status: "offen", grund: "" } : {}) });
}

async function erstattungMerken(tx: Tx, shop: Shop, b: ShopBestellung, e: ShopErstattung, vorStart: boolean): Promise<void> {
  const alt = await vorhandener(tx, shop.id, "erstattung", e.id);
  if (alt) {
    // Mit einem früheren Startdatum ist die Bestellung inzwischen da
    if (!vorStart && alt.status === "klaeren" && alt.grund === VOR_START) await vorgangSetzen(tx, alt.id, { status: "offen", grund: "" });
    return;
  }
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

/**
 * Testbestellungen, unbezahlte und kostenlose bleiben im Shop; eine unbezahlte kommt wieder, sobald sie bezahlt ist. Was OpenBuch schon kennt,
 * nimmt es immer auf: Sonst bliebe die Bestellung gebucht oder würde es noch, obwohl der Shop sie storniert hat.
 */
export async function bestellungAufnehmen(shop: Shop, b: ShopBestellung): Promise<void> {
  if (b.test) return;
  await withActor(SHOP_ACTOR, async (tx) => {
    const alt = await vorhandener(tx, shop.id, "bestellung", b.id);
    if (!alt && (b.bezahltAm === null || b.brutto === 0)) return;
    const vorStart = !alt && b.bezahltAm! < shop.ab;
    if (!vorStart) await bestellungMerken(tx, shop, b, alt);
    for (const e of b.erstattungen) if (e.brutto > 0 && e.datum >= shop.ab) await erstattungMerken(tx, shop, b, e, vorStart);
  });
}
