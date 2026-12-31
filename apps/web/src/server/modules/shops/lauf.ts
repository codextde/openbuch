import { SHOP_MAX_SEITEN, ShopApiError, shopSeiten } from "@haben/import";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { shops } from "../../db/openbuch/shops.ts";
import { reportInternalError, UserError, userMessage } from "../../errors.ts";
import type { UmsatzStand } from "../rechnungen/index.ts";
import { abrufen, gesehenLaden, gesehenMerken, shopClientVon, shopFehler, syncActor } from "../zahlungsdienstleister/index.ts";
import { bestellungAufnehmen } from "./aufnehmen.ts";
import { gepruefteEntwuerfe, uebernehmen } from "./uebernehmen.ts";
import { ANBIETER_NAME, shopLaden, verbundeneShops, zugangVon } from "./verbindung.ts";
import { type Shop, SHOP_ACTOR, type Weiter } from "./vorgang.ts";
import { zahlungenZuordnen } from "./zahlung.ts";

/*
 * Ein Lauf je Shop: geänderte Bestellungen holen, Belege anlegen, Zahlungen zuordnen. Jeder Schritt merkt sich seinen Stand, ein
 * abgebrochener Lauf macht beim nächsten Mal dort weiter.
 */

const merken = (id: string, werte: Partial<typeof shops.$inferInsert>) => withActor(SHOP_ACTOR, (tx) => tx.update(shops).set(werte).where(eq(shops.id, id)));

/** So lange holt ein Lauf höchstens neue Seiten; die übrigen Shops und Aufträge der Firma warten so lange */
const HOLEN_MS = 10 * 60_000;

/** Der Stand rückt erst weiter, wenn die Seite gemerkt ist; was ein Lauf nicht schafft, holt der nächste */
async function holen(shop: Shop, weiter: Weiter): Promise<void> {
  const bisZu = Date.now() + HOLEN_MS;
  const client = shopClientVon(zugangVon(shop), await gesehenLaden({ shopId: shop.id }));
  for await (const { bestellungen, bis, gesehen } of shopSeiten(client, shop.stand.toISOString(), SHOP_MAX_SEITEN)) {
    await weiter();
    for (const bestellung of bestellungen) await bestellungAufnehmen(shop, bestellung);
    await gesehenMerken(SHOP_ACTOR, { shopId: shop.id }, gesehen);
    if (bis !== null) await merken(shop.id, { stand: new Date(bis) });
    if (Date.now() > bisZu) return;
  }
}

/** Auf Millisekunden, so genau wie ein Datum in JavaScript: Der Zeitpunkt ist zugleich das Kennzeichen des Laufs */
const JETZT = sql<Date>`date_trunc('milliseconds', clock_timestamp())`;

/** So oft höchstens: Ein Lauf hat Tausende Schritte */
const ERNEUERN_MS = 30_000;

class LaufAbgeloest extends UserError {}

interface Lauf {
  weiter: Weiter;
  freigeben: () => Promise<unknown>;
}

/**
 * Nimmt den Shop für diesen Lauf; null, wenn ihn gerade ein anderer hat. Nach einer Stunde ohne `weiter` gilt er als abgebrochen. Hat ihn dann
 * ein anderer Lauf oder ist der Shop getrennt, hört dieser hier beim nächsten Schritt auf.
 */
async function belegen(id: string): Promise<Lauf | null> {
  const nehmen = async (wenn: ReturnType<typeof and>): Promise<Date | null> => {
    const [zeile] = await withActor(SHOP_ACTOR, (tx) =>
      tx
        .update(shops)
        .set({ laeuftSeit: JETZT })
        .where(and(eq(shops.id, id), wenn))
        .returning({ seit: shops.laeuftSeit }),
    );
    return zeile?.seit ?? null;
  };
  const anfang = await nehmen(or(isNull(shops.laeuftSeit), lt(shops.laeuftSeit, sql`now() - interval '1 hour'`)));
  if (!anfang) return null;
  // let: Kennzeichen dieses Laufs
  let marke = anfang;
  // let: wann es zuletzt neu war
  let zuletzt = 0;
  return {
    async weiter() {
      if (Date.now() - zuletzt < ERNEUERN_MS) return;
      zuletzt = Date.now();
      const neu = await nehmen(eq(shops.laeuftSeit, marke));
      if (!neu) throw new LaufAbgeloest("Ein anderer Abgleich hat diesen Shop übernommen.");
      marke = neu;
    },
    freigeben: () =>
      withActor(SHOP_ACTOR, (tx) =>
        tx
          .update(shops)
          .set({ laeuftSeit: null })
          .where(and(eq(shops.id, id), eq(shops.laeuftSeit, marke))),
      ),
  };
}

async function abgleich(shop: Shop, umsatzStand: UmsatzStand, { weiter, freigeben }: Lauf, vorher?: () => Promise<string[]>): Promise<string[]> {
  try {
    const meldungen = (await vorher?.()) ?? [];
    // Zuerst: Ein inzwischen festgeschriebener Entwurf gilt als gebucht, bevor neue Angaben zu seiner Bestellung kommen
    await gepruefteEntwuerfe(shop);
    await holen(shop, weiter);
    const offenGeblieben = await uebernehmen(shop, umsatzStand, weiter);
    const fehler = [...meldungen, ...offenGeblieben, ...(await zahlungenZuordnen(shop, weiter))];
    await merken(shop.id, { letzterAbruf: new Date(), letzterFehler: (offenGeblieben[0] ?? "").slice(0, 500) });
    return fehler;
  } catch (error) {
    if (error instanceof LaufAbgeloest) return [];
    const meldung = error instanceof ShopApiError ? shopFehler(ANBIETER_NAME[shop.anbieter], shop.anbieter, error).message : userMessage(error);
    const letzterFehler = (meldung ?? reportInternalError("Webshop", error)).slice(0, 500);
    await merken(shop.id, { letzterAbruf: new Date(), letzterFehler });
    return [letzterFehler];
  } finally {
    await freigeben();
  }
}

/** „Jetzt abgleichen“: holt vorher auch die Zahlungen, der Zeitplan hat das da schon getan */
export async function shopAbgleichen(id: string, umsatzStand: UmsatzStand): Promise<{ fehler: string[] }> {
  const shop = await shopLaden(id);
  zugangVon(shop);
  const lauf = await belegen(id);
  if (!lauf) throw new UserError("Dieser Shop wird gerade abgeglichen. Versuch es gleich noch einmal.");
  const zahlungen = async () => {
    const error = shop.pspConnectionId ? (await abrufen(syncActor(shop.anbieter), shop.pspConnectionId)).error : null;
    return error ? [`Zahlungen: ${error}`] : [];
  };
  return { fehler: await abgleich(shop, umsatzStand, lauf, zahlungen) };
}

export async function runDueShops(umsatzStand: UmsatzStand): Promise<{ shops: number; fehler: string[] }> {
  const fehler: string[] = [];
  const alle = await verbundeneShops();
  for (const { id, name } of alle) {
    const lauf = await belegen(id);
    if (!lauf) continue;
    for (const meldung of await abgleich(await shopLaden(id), umsatzStand, lauf)) fehler.push(`Webshop ${name}: ${meldung}`);
  }
  return { shops: alle.length, fehler };
}
