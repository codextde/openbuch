import { getExternalBankSources } from "../../server/functions/bank-quellen.ts";
import { getEtsySettings } from "../../server/functions/etsy.ts";
import { getAmazonSpSettings } from "../../server/functions/amazon.ts";
import { getStoreConnections } from "../../server/functions/stores.ts";
import { getEbayLoeschmeldungen } from "../../server/functions/ebay-loeschung.ts";
import { getQonto } from "../../server/functions/qonto.ts";
import { getAbrufprotokoll } from "../../server/functions/abrufprotokoll.ts";
import { getBankVerbindungen } from "../../server/functions/bank-verbindungen.ts";
import { getBankzugang } from "../../server/functions/bankzugang.ts";
import bankzugangStyles from "../../styles/bankzugang.css?url";
import ebayLoeschStyles from "../../styles/ebay-loeschmeldungen.css?url";
import bankStyles from "../../styles/bank.css?url";
import erweiterungenStyles from "../../styles/erweiterungen.css?url";
import type { AbrufAnbieter, AbrufErgebnis } from "../../lib/abrufprotokoll.ts";

/** Erste Seite für den Loader; „Mehr anzeigen“ lädt ältere Läufe über `before` nach */
export const ERSTE_SEITE = 25;

/** Daten des Bereichs, geladen mit den übrigen Einstellungen; das Protokoll filtert der Server nach der Adresse (#2874) */
export async function ladeVerbindungen(filter: VerbindungenSuche = {}) {
  const [seite, quellen, stores, etsy, amazon, ebayLoeschungen, qonto, protokoll, bankzugang] = await Promise.all([
    getBankVerbindungen(),
    getExternalBankSources(),
    getStoreConnections(),
    getEtsySettings(),
    getAmazonSpSettings(),
    getEbayLoeschmeldungen(),
    getQonto(),
    getAbrufprotokoll({ data: { limit: ERSTE_SEITE, anbieter: filter.anbieter, ergebnis: filter.ergebnis, von: filter.von, bis: filter.bis } }),
    getBankzugang(),
  ]);
  return { ...seite, ...quellen, stores, etsy, amazon, ebayLoeschungen, qonto, protokoll, bankzugang };
}

export const verbindungenStyles = [bankStyles, ebayLoeschStyles, bankzugangStyles, erweiterungenStyles];

export type VerbindungenDaten = Awaited<ReturnType<typeof ladeVerbindungen>>;
/** Rückleitung der Bank (#2168) in der Adresse der Einstellungen */
export type VerbindungenSuche = {
  abruf?: "ok" | "fehler";
  wahl?: string;
  /** Filter des Abrufprotokolls (#2874); sie stehen wie über allen Listen in der Adresse */
  anbieter?: AbrufAnbieter;
  ergebnis?: AbrufErgebnis;
  von?: string;
  bis?: string;
};
