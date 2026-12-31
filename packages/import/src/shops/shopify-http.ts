import { z } from "zod";
import { ShopApiError, shopHttp, type ShopHttpOptions } from "./http.ts";

/*
 * GraphQL Admin API von Shopify mit einer eigenen App des Betreibers. Zwei Arten von Zugang: Client-ID und Client-Secret aus dem
 * Dev Dashboard (Client Credentials Grant, ein Token gilt 24 Stunden) oder ein dauerhaftes Token `shpat_…` einer älteren App.
 * https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant
 */

export const SHOPIFY_VERSION = "2026-10";
export const SHOPIFY_HOST = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export type ShopifyZugang = { shop: string } & ({ token: string } | { clientId: string; clientSecret: string });

export interface ShopifyOptionen extends ShopHttpOptions {
  /** Nur für Tests: Adresse statt https://<shop> */
  basis?: string;
}

const antwort = z.looseObject({
  data: z.unknown(),
  errors: z
    .union([
      z.string(),
      z.array(
        z.looseObject({
          message: z.string(),
          path: z.array(z.union([z.string(), z.number()])).nullish(),
          extensions: z.looseObject({ code: z.string().nullish() }).nullish(),
        }),
      ),
    ])
    .optional(),
});

const VERSUCHE = 5;
const DROSSEL_MS = 2_000;

export function shopifyHttp(zugang: ShopifyZugang, optionen: ShopifyOptionen = {}) {
  if (!SHOPIFY_HOST.test(zugang.shop)) throw new ShopApiError("Die Adresse des Shops endet auf .myshopify.com.", 0);
  const json = shopHttp(optionen);
  const basis = optionen.basis ?? `https://${zugang.shop}`;
  const warten = optionen.sleep ?? ((ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms)));
  /** Das Token lebt so lange wie dieser Client, also höchstens einen Abruf lang */
  const gemerkt: { token?: Promise<string> } = {};

  async function anmelden(): Promise<string> {
    if ("token" in zugang) return zugang.token;
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: zugang.clientId, client_secret: zugang.clientSecret });
    const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
    const { daten } = await json(
      `${basis}/admin/oauth/access_token`,
      { method: "POST", headers, body: body.toString() },
      z.looseObject({ access_token: z.string().min(1) }),
    );
    return daten.access_token;
  }

  /** `darfFehlen`: Felder, die Shopify ohne Freigabe der Kundendaten leer lässt, statt die Antwort zu verweigern */
  return async function abfragen<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>, darfFehlen: readonly string[] = []): Promise<T> {
    gemerkt.token ??= anmelden();
    const headers = { "content-type": "application/json", accept: "application/json", "x-shopify-access-token": await gemerkt.token };
    // let: zählt die Versuche; die Drossel meldet Shopify mit HTTP 200
    for (let nr = 1; ; nr++) {
      const { daten } = await json(
        `${basis}/admin/api/${SHOPIFY_VERSION}/graphql.json`,
        { method: "POST", headers, body: JSON.stringify({ query, variables }) },
        antwort,
      );
      const gemeldet = typeof daten.errors === "string" ? [{ message: daten.errors, path: null, extensions: null }] : (daten.errors ?? []);
      const fehler = gemeldet.filter((f) => !(f.extensions?.code === "ACCESS_DENIED" && f.path?.some((teil) => darfFehlen.includes(String(teil)))));
      if (fehler.length === 0) return lesen(daten.data, schema);
      const gedrosselt = fehler.some((f) => f.extensions?.code === "THROTTLED");
      if (gedrosselt && nr < VERSUCHE) {
        await warten(DROSSEL_MS * nr);
        continue;
      }
      const verboten = fehler.find((f) => f.extensions?.code === "ACCESS_DENIED");
      throw new ShopApiError(
        verboten ? `Shopify verweigert den Zugriff: ${verboten.message.slice(0, 200)}` : `Shopify meldet: ${fehler[0]!.message.slice(0, 200)}`,
        verboten ? 403 : 200,
      );
    }
  };
}

function lesen<T>(daten: unknown, schema: z.ZodType<T>): T {
  const geprueft = schema.safeParse(daten);
  if (geprueft.success) return geprueft.data;
  const [problem] = geprueft.error.issues;
  throw new ShopApiError(`Unerwartete Antwort von Shopify (${problem?.path.join(".")}: ${problem?.message}).`, 200);
}
