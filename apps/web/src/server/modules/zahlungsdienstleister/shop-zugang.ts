import {
  SHOPIFY_HOST,
  ShopApiError,
  type ShopAnbieter,
  type ShopClient,
  shopifyClient,
  shopifyPaymentsClient,
  type ShopifyZugang,
  wooCommerceClient,
} from "@haben/import";
import { z } from "zod";
import { ausgehend } from "../../ausgehend.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { AdapterFeld } from "./adapter.ts";

/*
 * Zugang zu einem Webshop mit dem Schlüssel des Betreibers. Dieselben Angaben holen die Bestellungen (Modul shops) und die Bewegungen auf
 * dem Guthaben (Adapter woocommerce.ts und shopify.ts); beide speichern sie verschlüsselt für sich.
 */

export class ShopZugangError extends UserError {}

const geheim = z.string().trim().min(1).max(500);
const zugangSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("woocommerce"), adresse: z.string(), schluessel: geheim, geheimnis: geheim }),
  z.object({ art: z.literal("shopify-app"), adresse: z.string(), clientId: geheim, clientSecret: geheim }),
  z.object({ art: z.literal("shopify-token"), adresse: z.string(), token: geheim }),
]);
export type ShopZugang = z.infer<typeof zugangSchema>;

export const shopZugangLesen = (text: string): ShopZugang => zugangSchema.parse(JSON.parse(text));

/** Geheime Felder je Anbieter; die Adresse steht als Einstellung daneben */
export const SHOP_FELDER: Record<ShopAnbieter, AdapterFeld[]> = {
  woocommerce: [
    {
      name: "schluessel",
      label: "Consumer Key",
      art: "geheim",
      hint: "Beginnt mit ck_. Berechtigung „Lesen“ reicht; er liegt verschlüsselt in der Datenbank.",
    },
    { name: "geheimnis", label: "Consumer Secret", art: "geheim", hint: "Beginnt mit cs_" },
  ],
  shopify: [
    { name: "clientId", label: "Client-ID", art: "geheim", hint: "Aus deiner App im Dev Dashboard von Shopify; sie liegt verschlüsselt in der Datenbank." },
    { name: "clientSecret", label: "Client-Secret", art: "geheim" },
    {
      name: "token",
      label: "Zugriffstoken",
      art: "geheim",
      hint: "Nur für eine ältere App mit dauerhaftem Token (shpat_…), statt Client-ID und Client-Secret",
    },
  ],
};

/** Adresse eines WooCommerce-Shops ohne Schrägstrich am Ende: nur https, ohne Zugangsdaten und Parameter */
function wooAdresse(eingabe: string): string | null {
  const text = /^https?:\/\//i.test(eingabe) ? eingabe : `https://${eingabe}`;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
  return url.origin + url.pathname.replace(/\/(wp-admin|wp-json)(\/.*)?$/, "").replace(/\/+$/, "");
}

/** Shopify kennt jeden Shop unter <name>.myshopify.com, auch wenn er eine eigene Adresse hat */
function shopifyAdresse(eingabe: string): string | null {
  const imAdmin = /admin\.shopify\.com\/store\/([a-z0-9-]+)/i.exec(eingabe)?.[1];
  const name = (imAdmin ?? eingabe.replace(/^https?:\/\//i, "").split("/")[0]!).toLowerCase();
  const host = name.includes(".") ? name : `${name}.myshopify.com`;
  return SHOPIFY_HOST.test(host) ? host : null;
}

export function shopAdresse(anbieter: ShopAnbieter, eingabe: string): string {
  const adresse = anbieter === "woocommerce" ? wooAdresse(eingabe.trim()) : shopifyAdresse(eingabe.trim());
  if (adresse) return adresse;
  const meldung =
    anbieter === "woocommerce"
      ? "Trag die Adresse des Shops ein, wie sie im Browser steht, mit https://."
      : "Trag die Adresse des Shops ein, die auf .myshopify.com endet (Shopify-Admin › Einstellungen › Domains).";
  throw new ShopZugangError(meldung, { felder: ["adresse"] });
}

function ausFeldern(anbieter: ShopAnbieter, adresse: string, eingabe: Record<string, string>): ShopZugang | null {
  const wert = (name: string) => eingabe[name]?.trim() ?? "";
  if (anbieter === "shopify" && wert("token")) {
    if (wert("clientId") || wert("clientSecret"))
      throw new ShopZugangError("Trag entweder Client-ID und Client-Secret ein oder das Zugriffstoken.", { felder: ["token"] });
    return { art: "shopify-token", adresse, token: wert("token") };
  }
  const [erstes, zweites] = SHOP_FELDER[anbieter] as [AdapterFeld, AdapterFeld];
  if (!wert(erstes.name) && !wert(zweites.name)) return null;
  const fehlt = [erstes, zweites].find((feld) => !wert(feld.name));
  if (fehlt) throw new ShopZugangError(`${fehlt.label} fehlt.`, { felder: [fehlt.name] });
  return anbieter === "woocommerce"
    ? { art: "woocommerce", adresse, schluessel: wert("schluessel"), geheimnis: wert("geheimnis") }
    : { art: "shopify-app", adresse, clientId: wert("clientId"), clientSecret: wert("clientSecret") };
}

/**
 * Zugang aus dem Formular; null, wenn sich nichts ändert. Zu einer anderen Adresse gehört ein neuer Schlüssel: Den gespeicherten
 * schickt OpenBuch nie an einen Server, für den er nicht eingetragen wurde.
 */
export function shopZugangAusEingabe(anbieter: ShopAnbieter, adresse: string, eingabe: Record<string, string>, bisher: ShopZugang | null): ShopZugang | null {
  const neu = ausFeldern(anbieter, adresse, eingabe);
  if (neu) return neu;
  const [erstes] = SHOP_FELDER[anbieter];
  if (!bisher) throw new ShopZugangError(`${erstes!.label} fehlt.`, { felder: [erstes!.name] });
  if (bisher.adresse !== adresse)
    throw new ShopZugangError("Zu einer anderen Adresse gehört ein eigener Zugang. Trag ihn neu ein.", { felder: [erstes!.name] });
  return null;
}

type Abruf = (url: string, init?: RequestInit) => Promise<Response>;

// let: für Tests austauschbar, ein nachgebauter Shop statt des Netzes
let abruf: Abruf = ausgehend;
export function setShopAbruf(neu: Abruf | null) {
  abruf = neu ?? ausgehend;
}

const optionen = () => ({ fetch: ((url: string, init?: RequestInit) => abruf(url, init)) as typeof fetch });

const shopifyZugang = (zugang: Exclude<ShopZugang, { art: "woocommerce" }>): ShopifyZugang =>
  zugang.art === "shopify-token"
    ? { shop: zugang.adresse, token: zugang.token }
    : { shop: zugang.adresse, clientId: zugang.clientId, clientSecret: zugang.clientSecret };

const basis = () => {
  const { SHOP_API_URL } = env();
  return SHOP_API_URL ? { basis: SHOP_API_URL } : {};
};

export function shopClientVon(zugang: ShopZugang): ShopClient {
  if (zugang.art !== "woocommerce") return shopifyClient(shopifyZugang(zugang), { ...optionen(), ...basis() });
  return wooCommerceClient({ ...zugang, adresse: env().SHOP_API_URL ?? zugang.adresse }, optionen());
}

export function shopifyGuthabenVon(zugang: ShopZugang) {
  if (zugang.art === "woocommerce") throw new ShopZugangError("Dieser Zugang gehört zu WooCommerce, nicht zu Shopify.");
  return shopifyPaymentsClient(shopifyZugang(zugang), { ...optionen(), ...basis() });
}

export const shopHinweis = (zugang: ShopZugang): string =>
  (zugang.art === "woocommerce" ? zugang.schluessel : zugang.art === "shopify-token" ? zugang.token : zugang.clientId).slice(-4);

/** Fehler des Shops als Meldung; am Feld, wenn er den Zugang ablehnt */
export function shopFehler(name: string, anbieter: ShopAnbieter, error: unknown): ShopZugangError {
  const text = error instanceof Error ? error.message : String(error);
  const abgelehnt = error instanceof ShopApiError && (error.status === 401 || error.status === 403);
  return new ShopZugangError(`${name}: ${text}`, abgelehnt ? { felder: SHOP_FELDER[anbieter].slice(0, 2).map((f) => f.name) } : {});
}
