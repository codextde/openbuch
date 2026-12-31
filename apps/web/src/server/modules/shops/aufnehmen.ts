import { isDeepStrictEqual } from "node:util";
import { type Cents, formatEuro } from "@haben/core";
import { neueErstattungen, type ShopBestellung, type ShopErstattung } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { type ShopDaten, shopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { betraegeJeSatz } from "./einordnung.ts";
import { ERSTATTUNG_UNKLAR, nichtGanzErstattet, type Shop, SHOP_ACTOR, type Vorgang, vorgangSetzen } from "./vorgang.ts";

/*
 * Merkt sich, was der Shop liefert: bezahlte Bestellungen ab dem Startdatum und ihre Erstattungen. Jede Bestellung kommt bei jeder Änderung
 * wieder; ein gebuchter Vorgang bleibt, wie er ist, und bekommt höchstens einen Hinweis.
 */

export const VOR_START = "Die Bestellung liegt vor dem Startdatum und ist nicht in OpenBuch. Mindere die Einnahme von Hand, wenn sie bei dir gebucht ist.";

/** Die Vorgänge zu einer Bestellung: sie selbst oder ihre Erstattungen */
async function vorhandene(tx: Tx, shopId: string, art: Vorgang["art"], bestellung: string): Promise<Vorgang[]> {
  const t = shopVorgaenge;
  return tx
    .select()
    .from(t)
    .where(and(eq(t.shopId, shopId), eq(t.art, art), eq(t.bestellung, bestellung)))
    .orderBy(t.id)
    .for("update");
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
function abweichung(gebucht: Cents, b: ShopBestellung, erstattet: string): string {
  if (nichtGanzErstattet(b))
    return `Die Bestellung ist im Shop storniert, aber nicht ganz erstattet. Übernommen sind ${formatEuro(gebucht)}: Erstatte den Rest im Shop oder berichtige den Beleg von Hand.`;
  if (b.bezahltAm === null) return `Im Shop ist die Bestellung nicht mehr ganz bezahlt, übernommen sind ${formatEuro(gebucht)}. Prüf den Beleg.`;
  return erstattet || hinweisNachBuchen(gebucht, b);
}

/** Der Shop liefert die zuletzt geänderte Bestellung bei jedem Lauf wieder: Ein abgehakter Hinweis kommt nur mit neuem Inhalt zurück */
async function hinweisSetzen(tx: Tx, alt: Vorgang, b: ShopBestellung, erstattet: string): Promise<void> {
  const grund = abweichung(alt.brutto, b, erstattet);
  if (grund !== alt.grund && (grund === "" || grund !== alt.erledigt)) await vorgangSetzen(tx, alt.id, { grund });
}

async function bestellungMerken(tx: Tx, shop: Shop, b: ShopBestellung, alt: Vorgang | undefined): Promise<void> {
  const daten: ShopDaten = { art: "bestellung", bestellung: b };
  const werte = { nummer: b.nummer, brutto: b.brutto, waehrung: b.waehrung, land: (b.lieferung ?? b.rechnung).land };
  if (!alt) {
    const [neu] = await tx
      .insert(shopVorgaenge)
      .values({ ...werte, tag: b.bezahltAm ?? b.bestelltAm, shopId: shop.id, art: "bestellung", externId: b.id, bestellung: b.id })
      .returning({ id: shopVorgaenge.id });
    return datenSpeichern(tx, neu!.id, daten);
  }
  if (alt.status === "uebergangen" || alt.status === "gebucht") return;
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

async function erstattungAnlegen(tx: Tx, shop: Shop, b: ShopBestellung, e: ShopErstattung, klaeren: string | null): Promise<void> {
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
      ...(klaeren ? { status: "klaeren", grund: klaeren } : {}),
    })
    .onConflictDoNothing()
    .returning({ id: shopVorgaenge.id });
  if (neu) await datenSpeichern(tx, neu.id, { art: "erstattung", erstattung: e, bestellungBrutto: b.brutto, saetze: betraegeJeSatz(b) });
}

/**
 * Nimmt auf, was der Shop über die schon bekannten Erstattungen hinaus nennt, nach dem Betrag (`neueErstattungen`): Dieselbe kann mit einer
 * anderen Kennung wiederkommen. Gibt den Hinweis für die Bestellung zurück, wenn die Summen danach nicht zusammenpassen.
 */
async function erstattungenMerken(tx: Tx, shop: Shop, b: ShopBestellung, vorStart: boolean): Promise<string> {
  const bekannt = await vorhandene(tx, shop.id, "erstattung", b.id);
  const jetzt = b.erstattungen.filter((e) => e.brutto > 0 && (e.datum >= shop.ab || bekannt.some((v) => v.externId === e.id)));
  // Sagt der Shop inzwischen „alles erstattet“, steht die Summe fest, und auch die unklaren gehören dazu
  const geklaert = !jetzt.some((e) => e.unklar) && bekannt.every((v) => jetzt.some((e) => e.id === v.externId));
  // Mit einem früheren Startdatum ist die Bestellung inzwischen da
  for (const { id, status, grund } of bekannt)
    if (status === "klaeren" && ((!vorStart && grund === VOR_START) || (geklaert && grund === ERSTATTUNG_UNKLAR)))
      await vorgangSetzen(tx, id, { status: "offen", grund: "" });
  const { neu, unklar } = neueErstattungen(
    bekannt.map((v) => ({ id: v.externId, brutto: -v.brutto })),
    jetzt,
  );
  for (const e of neu) await erstattungAnlegen(tx, shop, b, e, vorStart ? VOR_START : null);
  for (const e of unklar) await erstattungAnlegen(tx, shop, b, e, vorStart ? VOR_START : ERSTATTUNG_UNKLAR);
  const summe = (betraege: Cents[]): Cents => betraege.reduce((s, betrag) => s + betrag, 0);
  const uebernommen = summe([...bekannt.map((v) => -v.brutto), ...[...neu, ...unklar].map((e) => e.brutto)]);
  const genannt = summe(jetzt.map((e) => e.brutto));
  const offen = unklar.length > 0 || bekannt.some((v) => v.status === "klaeren");
  return offen || uebernommen === genannt
    ? ""
    : `Der Shop nennt jetzt ${formatEuro(genannt)} als erstattet, übernommen sind ${formatEuro(uebernommen)}. Prüf die Erstattungen zu dieser Bestellung und berichtige sie von Hand.`;
}

/**
 * Testbestellungen, unbezahlte und kostenlose bleiben im Shop; eine unbezahlte kommt wieder, sobald sie bezahlt ist. Was OpenBuch schon kennt,
 * nimmt es immer auf: Sonst bliebe die Bestellung gebucht oder würde es noch, obwohl der Shop sie storniert hat.
 */
export async function bestellungAufnehmen(shop: Shop, b: ShopBestellung): Promise<void> {
  if (b.test) return;
  await withActor(SHOP_ACTOR, async (tx) => {
    const [alt] = await vorhandene(tx, shop.id, "bestellung", b.id);
    if (!alt && ((b.bezahltAm === null && !b.problem) || b.brutto === 0)) return;
    const vorStart = !alt && (b.bezahltAm ?? b.bestelltAm) < shop.ab;
    if (!vorStart) await bestellungMerken(tx, shop, b, alt);
    const erstattet = await erstattungenMerken(tx, shop, b, vorStart);
    if (alt?.status === "gebucht") await hinweisSetzen(tx, alt, b, erstattet);
  });
}
