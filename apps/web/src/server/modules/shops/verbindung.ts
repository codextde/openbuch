import { addDays } from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { SHOP_ANBIETER, SHOP_BELEGARTEN, SHOP_LEISTUNGEN, SHOP_ZEITPUNKTE, shops, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { UserError, userMessage } from "../../errors.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import {
  alleVerbindungen,
  entferneVerbindung,
  shopAdresse,
  shopClientVon,
  shopFehler,
  shopHinweis,
  type ShopZugang,
  shopZugangAusEingabe,
  shopZugangLesen,
  speichereVerbindung,
} from "../zahlungsdienstleister/index.ts";
import type { Shop } from "./vorgang.ts";

/*
 * Webshops verbinden, ändern und trennen. Der Zugang liegt verschlüsselt in ciphertext und geht nie an den Browser zurück. Trennen löscht
 * ihn; was übernommen ist, bleibt, damit derselbe Shop später nichts doppelt bringt.
 */

export const ANBIETER_NAME = { woocommerce: "WooCommerce", shopify: "Shopify" } as const;

export const shopSchema = z.object({
  /** fehlt: neuer Shop */
  id: z.uuid().optional(),
  anbieter: z.enum(SHOP_ANBIETER),
  name: z.string().trim().min(1, "Name fehlt").max(100),
  adresse: z.string().trim().min(1, "Adresse des Shops fehlt").max(300),
  /** Geheime Felder; leer: gespeicherte behalten */
  eingabe: z.record(z.string(), z.string().max(500)).default({}),
  ab: z.iso.date(),
  belegart: z.enum(SHOP_BELEGARTEN),
  zeitpunkt: z.enum(SHOP_ZEITPUNKTE).default("zahlung"),
  leistung: z.enum(SHOP_LEISTUNGEN).default("ware"),
  senden: z.boolean().default(false),
  /** Zahlungen, Gebühren und Auszahlungen auf ein eigenes Verrechnungskonto holen */
  zahlungen: z.boolean().default(false),
});
export type ShopEingabe = z.input<typeof shopSchema>;
type Eingabe = z.output<typeof shopSchema>;

const verschluesselt = (zugang: ShopZugang) => encrypt(new TextEncoder().encode(JSON.stringify(zugang)));

function gespeichert(shop: Shop | undefined): ShopZugang | null {
  const text = shop?.ciphertext ? gespeicherterZugang(shop.ciphertext) : null;
  return text === null ? null : shopZugangLesen(text);
}

export function zugangVon(shop: Shop): ShopZugang {
  if (!shop.ciphertext) throw new UserError("Der Shop ist getrennt.");
  const zugang = gespeichert(shop);
  if (!zugang) throw new UserError(ZUGANG_UNLESBAR);
  return zugang;
}

/** Dieselben Felder, wie das Formular sie schickt, für die Verbindung des Verrechnungskontos */
const felderVon = (zugang: ShopZugang): Record<string, string> =>
  zugang.art === "woocommerce"
    ? { schluessel: zugang.schluessel, geheimnis: zugang.geheimnis }
    : zugang.art === "shopify-token"
      ? { token: zugang.token }
      : { clientId: zugang.clientId, clientSecret: zugang.clientSecret };

async function pruefen(data: Eingabe, zugang: ShopZugang): Promise<string[]> {
  try {
    const shop = await shopClientVon(zugang).pruefen();
    const alt = data.ab < new Date(Date.parse(today()) - 60 * 86_400_000).toISOString().slice(0, 10);
    const waehrung =
      shop.waehrung && shop.waehrung !== "EUR"
        ? [`Der Shop rechnet in ${shop.waehrung}. OpenBuch übernimmt nur Bestellungen in Euro, andere stehen unter „Zu klären“.`]
        : [];
    // Der einzige Hinweis von Shopify betrifft Bestellungen vor mehr als 60 Tagen
    return [...waehrung, ...(alt || data.anbieter !== "shopify" ? shop.hinweise : [])];
  } catch (error) {
    throw shopFehler(ANBIETER_NAME[data.anbieter], data.anbieter, error);
  }
}

async function einstellungenPruefen(data: Eingabe): Promise<void> {
  if (data.ab > today()) throw new UserError("Der erste Tag liegt in der Zukunft.", { felder: ["ab"] });
  const { versteuerung, kleinunternehmer } = await loadCompany();
  if (data.zeitpunkt === "versand" && versteuerung === "soll" && !kleinunternehmer)
    throw new UserError(
      "Bei Soll-Versteuerung entsteht die Steuer einer vorausbezahlten Bestellung schon mit der Zahlung (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG). Wähle „sobald bezahlt“.",
      { felder: ["zeitpunkt"] },
    );
}

/** Verbindet das Verrechnungskonto oder gibt ihm den neuen Zugang; klappt es nicht, bleibt der Shop verbunden und der Grund ist ein Hinweis */
async function kontoVerbinden(actor: string, shop: Shop, zugang: ShopZugang): Promise<string[]> {
  const bisher = shop.pspConnectionId ? (await alleVerbindungen()).find((v) => v.id === shop.pspConnectionId) : undefined;
  try {
    const { id, hinweise } = await speichereVerbindung(actor, {
      ...(bisher ? { id: bisher.id, bankAccountId: bisher.bankAccountId, rhythmus: bisher.rhythmus as "taeglich" } : {}),
      provider: shop.anbieter,
      name: bisher?.name ?? shop.name,
      eingabe: felderVon(zugang),
      config: { ...bisher?.config, adresse: shop.adresse },
      // Ein früherer Start gilt auch für die Zahlungen; ein späterer lässt das Konto, wie es ist
      fetchFrom: [bisher?.abrufStart ?? shop.ab, shop.ab].sort()[0]!,
    });
    await withActor(actor, (tx) => tx.update(shops).set({ pspConnectionId: id }).where(eq(shops.id, shop.id)));
    return hinweise;
  } catch (error) {
    const grund = userMessage(error);
    if (grund === undefined) throw error;
    return [`Die Zahlungen sind nicht verbunden. ${grund}`];
  }
}

/** Der Shop rechnet in UTC, der erste Tag beginnt in Deutschland früher: einen Tag Luft. Was davor bezahlt ist, lässt aufnehmen.ts weg */
const anfang = (tag: string) => new Date(`${addDays(tag, -1)}T00:00:00Z`);

export async function shopSpeichern(actor: string, input: ShopEingabe): Promise<{ id: string; hinweise: string[] }> {
  const data = shopSchema.parse(input);
  await einstellungenPruefen(data);
  const adresse = shopAdresse(data.anbieter, data.adresse);
  const [zurAdresse] = await db
    .select()
    .from(shops)
    .where(and(eq(shops.anbieter, data.anbieter), eq(shops.adresse, adresse)));
  const bisher = data.id ? (await db.select().from(shops).where(eq(shops.id, data.id)))[0] : zurAdresse;
  if (data.id && !bisher) throw new UserError("Den Shop gibt es nicht mehr.");
  if (bisher && bisher.anbieter !== data.anbieter) throw new UserError("Der Anbieter eines Shops lässt sich nicht ändern.");
  if (zurAdresse && zurAdresse.id !== bisher?.id) throw new UserError(`Dieser Shop ist schon als „${zurAdresse.name}“ verbunden.`, { felder: ["adresse"] });
  if (!data.id && bisher?.ciphertext) throw new UserError(`Dieser Shop ist schon als „${bisher.name}“ verbunden.`, { felder: ["adresse"] });
  if (bisher && bisher.adresse !== adresse) await adresseFrei(bisher);
  const neu = shopZugangAusEingabe(data.anbieter, adresse, data.eingabe, gespeichert(bisher));
  const zugang = neu ?? gespeichert(bisher)!;
  const hinweise = neu || bisher?.ab !== data.ab ? await pruefen(data, zugang) : [];
  const { name, ab, belegart, zeitpunkt, leistung, senden, anbieter } = data;
  const werte = {
    ...{ name, ab, belegart, zeitpunkt, leistung, senden, anbieter, adresse },
    ...(neu ? { ciphertext: verschluesselt(neu), keyHint: shopHinweis(neu), letzterFehler: "" } : {}),
    // Ein früherer Start holt alles seither noch einmal; was schon da ist, erkennt OpenBuch an der Kennung
    ...(!bisher || ab < bisher.ab ? { stand: anfang(ab) } : {}),
  };
  const [shop] = await withActor(actor, (tx) =>
    bisher
      ? tx.update(shops).set(werte).where(eq(shops.id, bisher.id)).returning()
      : tx
          .insert(shops)
          .values({ ...werte, stand: anfang(ab) })
          .returning(),
  );
  const kontoNachziehen = shop!.pspConnectionId && (neu || (bisher && ab < bisher.ab));
  const konto = data.zahlungen || kontoNachziehen ? await kontoVerbinden(actor, shop!, zugang) : [];
  return { id: shop!.id, hinweise: [...hinweise, ...konto] };
}

/** Kennungen zählen je Shop: Mit übernommenen Bestellungen gehört eine andere Adresse zu einem anderen Shop */
async function adresseFrei(shop: Shop): Promise<void> {
  const [einer] = await db.select({ id: shopVorgaenge.id }).from(shopVorgaenge).where(eq(shopVorgaenge.shopId, shop.id)).limit(1);
  if (einer) throw new UserError("Zu diesem Shop sind schon Bestellungen übernommen. Verbinde die andere Adresse als neuen Shop.", { felder: ["adresse"] });
}

/** Löscht den Zugang, auch den des Verrechnungskontos; Belege, Umsätze und Vorgänge bleiben */
export async function shopTrennen(actor: string, id: string): Promise<void> {
  const [shop] = await withActor(actor, (tx) =>
    tx.update(shops).set({ ciphertext: null, keyHint: "", letzterFehler: "", laeuftSeit: null }).where(eq(shops.id, id)).returning(),
  );
  if (shop?.pspConnectionId) await entferneVerbindung(actor, shop.pspConnectionId);
}

export async function shopLaden(id: string): Promise<Shop> {
  const [shop] = await db.select().from(shops).where(eq(shops.id, id));
  if (!shop) throw new UserError("Den Shop gibt es nicht mehr.");
  return shop;
}

export const verbundeneShops = (): Promise<Shop[]> => db.select().from(shops).where(sql`${shops.ciphertext} is not null`).orderBy(shops.angelegtAm);
