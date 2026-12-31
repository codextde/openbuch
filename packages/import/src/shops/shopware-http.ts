import { z } from "zod";
import { ShopApiError, shopHttp, type ShopHttpOptions } from "./http.ts";

/*
 * Admin API von Shopware 6 mit einer Integration des Betreibers (Client Credentials Grant). Das Token gilt nur Minuten, deshalb holt der
 * Client rechtzeitig ein neues, auch mitten in einem langen Abruf.
 * https://developer.shopware.com/docs/guides/development/integrations-api/
 */

export interface ShopwareZugang {
  /** Adresse des Shops ohne `/admin` und `/api` */
  adresse: string;
  zugangsId: string;
  schluessel: string;
}

/** So lange vor dem Ablauf holt OpenBuch ein neues Token */
const LUFT_MS = 30_000;

const tokenAntwort = z.looseObject({ access_token: z.string().min(1), expires_in: z.number().positive().default(600) });

export function shopwareHttp({ adresse, zugangsId, schluessel }: ShopwareZugang, optionen: ShopHttpOptions = {}) {
  const json = shopHttp(optionen);
  const jetzt = optionen.now ?? Date.now;
  const basis = `${adresse.replace(/\/+$/, "")}/api`;
  const kopf = { "content-type": "application/json", accept: "application/json" };
  const gemerkt = { token: "", bis: 0 };

  async function anmelden(): Promise<string> {
    if (gemerkt.token && gemerkt.bis > jetzt()) return gemerkt.token;
    const body = JSON.stringify({ grant_type: "client_credentials", client_id: zugangsId, client_secret: schluessel });
    const { daten } = await json(`${basis}/oauth/token`, { method: "POST", headers: kopf, body }, tokenAntwort).catch((error: unknown) => {
      // Shopware antwortet auf eine unbekannte Zugangs-ID je nach Version mit 400 oder 401
      if (error instanceof ShopApiError && (error.status === 400 || error.status === 401))
        throw new ShopApiError("Der Shop kennt Zugangs-ID oder Sicherheitsschlüssel nicht. Prüf beide, auch auf fehlende Zeichen.", 401);
      throw error;
    });
    gemerkt.token = daten.access_token;
    gemerkt.bis = jetzt() + daten.expires_in * 1000 - LUFT_MS;
    return gemerkt.token;
  }

  /** `POST /api/search/<Entität>`; ein abgelaufenes oder zurückgezogenes Token holt es einmal neu */
  return async function suchen<T>(entitaet: string, kriterien: object, schema: z.ZodType<T>): Promise<T> {
    const versuch = async () => {
      const authorization = `Bearer ${await anmelden()}`;
      return json(`${basis}/search/${entitaet}`, { method: "POST", headers: { ...kopf, authorization }, body: JSON.stringify(kriterien) }, schema);
    };
    const altes = gemerkt.token !== "";
    const { daten } = await versuch().catch((error: unknown) => {
      if (!altes || !(error instanceof ShopApiError) || error.status !== 401) throw error;
      gemerkt.token = "";
      return versuch();
    });
    return daten;
  };
}
