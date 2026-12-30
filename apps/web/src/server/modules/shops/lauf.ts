import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { shops } from "../../db/openbuch/shops.ts";
import { reportInternalError, UserError, userMessage } from "../../errors.ts";
import type { UmsatzStand } from "../rechnungen/index.ts";
import { abrufen, shopClientVon, syncActor } from "../zahlungsdienstleister/index.ts";
import { bestellungAufnehmen } from "./aufnehmen.ts";
import { uebernehmen } from "./uebernehmen.ts";
import { shopLaden, verbundeneShops, zugangVon } from "./verbindung.ts";
import { type Shop, SHOP_ACTOR } from "./vorgang.ts";
import { zahlungenZuordnen } from "./zahlung.ts";

/*
 * Ein Lauf je Shop: geänderte Bestellungen holen, Belege anlegen, Zahlungen zuordnen. Jeder Schritt merkt sich seinen Stand, ein
 * abgebrochener Lauf macht beim nächsten Mal dort weiter.
 */

const merken = (id: string, werte: Partial<typeof shops.$inferInsert>) => withActor(SHOP_ACTOR, (tx) => tx.update(shops).set(werte).where(eq(shops.id, id)));

/** Seite für Seite, älteste Änderung zuerst; der Stand rückt erst weiter, wenn die Seite gemerkt ist */
async function holen(shop: Shop): Promise<void> {
  const client = shopClientVon(zugangVon(shop));
  // let: Stand der nächsten Seite
  let seit = shop.stand.toISOString();
  for (;;) {
    const { bestellungen, bis, weitere } = await client.seite(seit);
    for (const bestellung of bestellungen) await bestellungAufnehmen(shop, bestellung);
    if (bis !== null) {
      seit = new Date(bis).toISOString();
      await merken(shop.id, { stand: new Date(bis) });
    }
    if (!weitere || bis === null) return;
  }
}

/** Nimmt den Shop für diesen Lauf; false, wenn ihn gerade ein anderer hat */
async function belegen(id: string): Promise<boolean> {
  const frei = or(isNull(shops.laeuftSeit), lt(shops.laeuftSeit, sql`now() - interval '1 hour'`));
  const zeilen = await withActor(SHOP_ACTOR, (tx) =>
    tx
      .update(shops)
      .set({ laeuftSeit: sql`now()` })
      .where(and(eq(shops.id, id), frei))
      .returning({ id: shops.id }),
  );
  return zeilen.length > 0;
}

async function abgleich(shop: Shop, umsatzStand: UmsatzStand): Promise<string[]> {
  try {
    await holen(shop);
    const fehler = [...(await uebernehmen(shop, umsatzStand)), ...(await zahlungenZuordnen(shop))];
    await merken(shop.id, { letzterAbruf: new Date(), letzterFehler: "" });
    return fehler;
  } catch (error) {
    const letzterFehler = (userMessage(error) ?? reportInternalError("Webshop", error)).slice(0, 500);
    await merken(shop.id, { letzterAbruf: new Date(), letzterFehler });
    return [letzterFehler];
  } finally {
    await merken(shop.id, { laeuftSeit: null });
  }
}

/** „Jetzt abgleichen“: holt vorher auch die Zahlungen, der Zeitplan hat das da schon getan */
export async function shopAbgleichen(id: string, umsatzStand: UmsatzStand): Promise<{ fehler: string[] }> {
  const shop = await shopLaden(id);
  zugangVon(shop);
  if (!(await belegen(id))) throw new UserError("Dieser Shop wird gerade abgeglichen. Versuch es gleich noch einmal.");
  const zahlungen = shop.pspConnectionId ? (await abrufen(syncActor(shop.anbieter), shop.pspConnectionId)).error : null;
  return { fehler: [...(zahlungen ? [`Zahlungen: ${zahlungen}`] : []), ...(await abgleich(shop, umsatzStand))] };
}

export async function runDueShops(umsatzStand: UmsatzStand): Promise<{ shops: number; fehler: string[] }> {
  const fehler: string[] = [];
  const alle = await verbundeneShops();
  for (const { id, name } of alle) {
    if (!(await belegen(id))) continue;
    for (const meldung of await abgleich(await shopLaden(id), umsatzStand)) fehler.push(`Webshop ${name}: ${meldung}`);
  }
  return { shops: alle.length, fehler };
}

