import {
  SHOPIFY_HOST,
  ShopApiError,
  type ShopAnbieter,
  type ShopClient,
  epagesClient,
  shopifyClient,
  shopifyPaymentsClient,
  type ShopifyZugang,
  shopwareClient,
  wooCommerceClient,
} from "@haben/import";
import { z } from "zod";
import { ausgehend } from "../../ausgehend.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { AdapterFeld } from "./adapter.ts";

/*
 * Zugang zu einem Webshop mit dem Schlüssel des Betreibers. Dieselben Angaben holen die Bestellungen (Modul shops) und die Bewegungen auf
 * dem Guthaben (Adapter bestellshops.ts und shopify.ts); beide speichern sie verschlüsselt für sich.
 */

export class ShopZugangError extends UserError {}

const geheim = z.string().trim().min(1).max(500);
const zugangSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("woocommerce"), adresse: z.string(), schluessel: geheim, geheimnis: geheim }),
  z.object({ art: z.literal("shopify-app"), adresse: z.string(), clientId: geheim, clientSecret: geheim }),
  z.object({ art: z.literal("shopify-token"), adresse: z.string(), token: geheim }),
  z.object({ art: z.literal("shopware"), adresse: z.string(), zugangsId: geheim, sicherheitsschluessel: geheim }),
  z.object({ art: z.literal("epages"), adresse: z.string(), token: geheim }),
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
  shopware: [
    { name: "zugangsId", label: "Zugangs-ID", art: "geheim", hint: "Aus der Integration in Shopware; sie liegt verschlüsselt in der Datenbank." },
    { name: "sicherheitsschluessel", label: "Sicherheitsschlüssel", art: "geheim", hint: "Shopware zeigt ihn nur beim Anlegen der Integration" },
  ],
  epages: [{ name: "token", label: "Token", art: "geheim", hint: "Das „Access token“ der App; es liegt verschlüsselt in der Datenbank." }],
};

/** Adresse eines Shops ohne Schrägstrich am Ende: nur https, ohne Zugangsdaten, Parameter und `rest`, den Weg zur Verwaltung */
function eigeneAdresse(eingabe: string, rest: RegExp): string | null {
  const text = /^https?:\/\//i.test(eingabe) ? eingabe : `https://${eingabe}`;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
  return url.origin + url.pathname.replace(rest, "").replace(/\/+$/, "");
}

/**
 * Adresse der Schnittstelle von ePages. Die Kennung des Shops steht auch in jeder Adresse der Verwaltung und des Shops selbst:
 * https://<Shop>/epages/<Kennung>.admin
 */
function epagesAdresse(eingabe: string): string | null {
  const url = eigeneAdresse(eingabe, /$^/);
  const [, basis, kennung] = /^(https:\/\/[^/]+)\/(?:rs\/shops|epages)\/([\w-]+)(?:\.\w+)?(?:\/|$)/.exec(url ?? "") ?? [];
  return kennung ? `${basis}/rs/shops/${kennung}` : null;
}

/** Shopify kennt jeden Shop unter <name>.myshopify.com, auch wenn er eine eigene Adresse hat */
function shopifyAdresse(eingabe: string): string | null {
  const imAdmin = /admin\.shopify\.com\/store\/([a-z0-9-]+)/i.exec(eingabe)?.[1];
  const name = (imAdmin ?? eingabe.replace(/^https?:\/\//i, "").split("/")[0]!).toLowerCase();
  const host = name.includes(".") ? name : `${name}.myshopify.com`;
  return SHOPIFY_HOST.test(host) ? host : null;
}

const WIE_IM_BROWSER = "Trag die Adresse des Shops ein, wie sie im Browser steht, mit https://.";
const ADRESSEN: Record<ShopAnbieter, { lesen: (eingabe: string) => string | null; meldung: string }> = {
  woocommerce: { lesen: (eingabe) => eigeneAdresse(eingabe, /\/(wp-admin|wp-json)(\/.*)?$/), meldung: WIE_IM_BROWSER },
  shopware: { lesen: (eingabe) => eigeneAdresse(eingabe, /\/(admin|api)(\/.*)?$/), meldung: WIE_IM_BROWSER },
  epages: {
    lesen: epagesAdresse,
    meldung:
      "Trag die Adresse der Schnittstelle ein, etwa https://shop.beispiel.de/rs/shops/meinshop, oder die der Verwaltung deines Shops (…/epages/meinshop.admin).",
  },
  shopify: { lesen: shopifyAdresse, meldung: "Trag die Adresse des Shops ein, die auf .myshopify.com endet (Shopify-Admin › Einstellungen › Domains)." },
};

export function shopAdresse(anbieter: ShopAnbieter, eingabe: string): string {
  const { lesen, meldung } = ADRESSEN[anbieter];
  const adresse = lesen(eingabe.trim());
  if (!adresse) throw new ShopZugangError(meldung, { felder: ["adresse"] });
  return adresse;
}

function ausFeldern(anbieter: ShopAnbieter, adresse: string, eingabe: Record<string, string>): ShopZugang | null {
  const wert = (name: string) => eingabe[name]?.trim() ?? "";
  if (anbieter === "shopify" && wert("token")) {
    if (wert("clientId") || wert("clientSecret"))
      throw new ShopZugangError("Trag entweder Client-ID und Client-Secret ein oder das Zugriffstoken.", { felder: ["token"] });
    return { art: "shopify-token", adresse, token: wert("token") };
  }
  const noetig = SHOP_FELDER[anbieter].slice(0, 2);
  if (noetig.every((feld) => !wert(feld.name))) return null;
  const fehlt = noetig.find((feld) => !wert(feld.name));
  if (fehlt) throw new ShopZugangError(`${fehlt.label} fehlt.`, { felder: [fehlt.name] });
  const felder = Object.fromEntries(noetig.map((feld) => [feld.name, wert(feld.name)]));
  return zugangSchema.parse({ art: anbieter === "shopify" ? "shopify-app" : anbieter, adresse, ...felder });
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

type AufShopify = Extract<ShopZugang, { art: "shopify-app" | "shopify-token" }>;
const istShopify = (zugang: ShopZugang): zugang is AufShopify => zugang.art === "shopify-app" || zugang.art === "shopify-token";
const shopifyZugang = (zugang: AufShopify): ShopifyZugang =>
  zugang.art === "shopify-token"
    ? { shop: zugang.adresse, token: zugang.token }
    : { shop: zugang.adresse, clientId: zugang.clientId, clientSecret: zugang.clientSecret };

const basis = () => {
  const { SHOP_API_URL } = env();
  return SHOP_API_URL ? { basis: SHOP_API_URL } : {};
};

/** `gesehen`: Abdrucke früherer Abrufe, die nur ePages braucht (shop-gesehen.ts) */
export function shopClientVon(zugang: ShopZugang, gesehen?: ReadonlyMap<string, string>): ShopClient {
  if (istShopify(zugang)) return shopifyClient(shopifyZugang(zugang), { ...optionen(), ...basis() });
  const { SHOP_API_URL } = env();
  const adresse = SHOP_API_URL ?? zugang.adresse;
  if (zugang.art === "shopware") return shopwareClient({ adresse, zugangsId: zugang.zugangsId, schluessel: zugang.sicherheitsschluessel }, optionen());
  if (zugang.art === "epages")
    return epagesClient({ adresse: SHOP_API_URL ? SHOP_API_URL + new URL(zugang.adresse).pathname : adresse, token: zugang.token }, { ...optionen(), gesehen });
  return wooCommerceClient({ ...zugang, adresse }, optionen());
}

export function shopifyGuthabenVon(zugang: ShopZugang) {
  if (!istShopify(zugang)) throw new ShopZugangError("Dieser Zugang gehört nicht zu Shopify.");
  return shopifyPaymentsClient(shopifyZugang(zugang), { ...optionen(), ...basis() });
}

/** Die letzten Zeichen des Schlüssels, an denen man ihn im Shop wiedererkennt */
export function shopHinweis(zugang: ShopZugang): string {
  const schluessel = { woocommerce: "schluessel", "shopify-app": "clientId", "shopify-token": "token", shopware: "zugangsId", epages: "token" }[zugang.art];
  return String((zugang as Record<string, string>)[schluessel]).slice(-4);
}

/** Fehler des Shops als Meldung; am Feld, wenn er den Zugang ablehnt */
export function shopFehler(name: string, anbieter: ShopAnbieter, error: unknown): ShopZugangError {
  const text = error instanceof Error ? error.message : String(error);
  const abgelehnt = error instanceof ShopApiError && (error.status === 401 || error.status === 403);
  return new ShopZugangError(`${name}: ${text}`, abgelehnt ? { felder: SHOP_FELDER[anbieter].slice(0, 2).map((f) => f.name) } : {});
}
