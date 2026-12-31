import { ShopApiError, type ShopAnbieter, type ShopBestellung, type ShopBewegung, shopLieferung, type ShopSeite, shopSeiten } from "@haben/import";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import type { PspAdapter } from "./adapter.ts";
import { minusDays, utcDay } from "./regeln.ts";
import { SHOP_FELDER, shopAdresse, shopClientVon, shopFehler, type ShopZugang, shopHinweis, shopZugangAusEingabe, shopZugangLesen } from "./shop-zugang.ts";

/*
 * Adapter für Shops, die ihre Zahlungen nur an der Bestellung nennen (WooCommerce, Shopware, ePages): Jede Zahlung, ihre Gebühr und jede
 * Erstattung wird ein Umsatz auf dem Verrechnungskonto des Shops. Das ist für Zahlungsarten gedacht, die OpenBuch nicht selbst abruft
 * (WooPayments, Klarna, Mollie …); die Auszahlung auf der Bank gleicht sie dann aus. PayPal, Stripe und Überweisungen kommen aus ihrer
 * eigenen Quelle und bleiben hier aus.
 */

type Bestellshop = Exclude<ShopAnbieter, "shopify">;

/** Zahlungsarten, die ein neues Konto auslässt; ein Stern am Ende steht für jeden Rest */
const OHNE: Record<Bestellshop, string> = {
  woocommerce: "bacs, cheque, cod, paypal, ppcp-gateway, stripe",
  shopware: "payment_prepayment, payment_invoicepayment, payment_cashpayment, payment_debitpayment, swag_paypal_*, stripe*",
  epages: "Vorkasse, Vorauskasse, Überweisung, Rechnung, Nachnahme, Barzahlung, Lastschrift, Payment in advance, Invoice, PayPal*, Stripe*",
};

const liste = (text: string) => [
  ...new Set(
    text
      .split(/[,;\n]+/)
      .map((teil) => teil.trim())
      .filter(Boolean),
  ),
];

/** Ob die Zahlungsart in der Liste steht; Groß- und Kleinschreibung zählt nicht */
function ausgenommen(namen: readonly string[], zahlungsart: string): boolean {
  const gesucht = zahlungsart.toLowerCase();
  return namen.some((name) => (name.endsWith("*") ? gesucht.startsWith(name.slice(0, -1).toLowerCase()) : gesucht === name.toLowerCase()));
}

const istBestellshop = (provider: string): provider is Bestellshop => provider in OHNE;

/** Ob OpenBuch eine Zahlung dieser Art auf das Verrechnungskonto des Shops holt; Shopify nennt seine eigene „shopify_payments“ */
export function kommtAufsShopkonto({ provider, config }: { provider: string; config: Record<string, unknown> }, zahlungsart: string): boolean {
  if (!istBestellshop(provider)) return zahlungsart === "" || /^shop/i.test(zahlungsart);
  return !ausgenommen(liste(String(config.ausgenommen ?? OHNE[provider])), zahlungsart);
}

const configSchema = (anbieter: Bestellshop) =>
  z
    .object({
      adresse: z.string().transform((text) => shopAdresse(anbieter, text)),
      ausgenommen: z
        .string()
        .max(500)
        .default(OHNE[anbieter])
        .transform((text) => liste(text).join(", ")),
    })
    .strict();
type Config = z.infer<ReturnType<typeof configSchema>>;

const UEBERLAPP_TAGE = 7;

/** Umsätze einer Bestellung im Fenster; Rest einer Bestellung ohne Zahlung oder mit ausgenommener Zahlungsart bleibt aus */
function bewegungenAus(b: ShopBestellung, ohne: readonly string[], von: string, bis: string): ShopBewegung[] {
  if (b.bezahltAm === null || b.test || ausgenommen(ohne, b.zahlungsart.id)) return [];
  const gemeinsam = { waehrung: b.waehrung, gegenpartei: b.rechnung.firma || b.rechnung.name || `Bestellung ${b.nummer}`, bestellung: b.id };
  const zahlung: ShopBewegung = {
    ...gemeinsam,
    id: b.id,
    art: "payment",
    datum: b.bezahltAm,
    zeit: `${b.bezahltAm}T12:00:00Z`,
    brutto: b.brutto,
    gebuehr: b.gebuehr,
    zweck: [`Bestellung ${b.nummer}`, b.zahlungsreferenz].filter(Boolean).join(" · "),
    typ: b.zahlungsart.name || "Zahlung",
  };
  const erstattungen = b.erstattungen.map(
    (e): ShopBewegung => ({
      ...gemeinsam,
      id: `refund-${e.id}`,
      art: "refund",
      datum: e.datum,
      zeit: `${e.datum}T12:00:00Z`,
      brutto: -e.brutto,
      gebuehr: 0,
      zweck: [`Erstattung · Bestellung ${b.nummer}`, e.grund].filter(Boolean).join(" · "),
      typ: "Erstattung",
    }),
  );
  return [zahlung, ...erstattungen].filter((u) => u.brutto !== 0 && u.datum >= von && u.datum <= bis);
}

/** Je Seite 50 Bestellungen. Nur die ganze Liste zeigt alle Zahlungen eines Zeitraums, deshalb ist hier mehr erlaubt als je Lauf im Modul shops */
const MAX_SEITEN = 500;

async function alleSeit(zugang: ShopZugang, von: string): Promise<ShopBestellung[]> {
  const gefunden = new Map<string, ShopBestellung>();
  // let: Ob nach der letzten erlaubten Seite noch welche kämen
  let letzte: ShopSeite | null = null;
  for await (const seite of shopSeiten(shopClientVon(zugang), `${minusDays(von, 1)}T00:00:00.000Z`, MAX_SEITEN)) {
    for (const b of seite.bestellungen) gefunden.set(b.id, b);
    letzte = seite;
  }
  if (letzte?.weitere) throw new ShopApiError(`Seit dem ${formatDate(von)} sind mehr als 25.000 Bestellungen geändert. Setz den Start des Abrufs später.`, 200);
  return [...gefunden.values()];
}

type Angaben = Pick<PspAdapter, "name" | "beschreibung" | "link" | "zugangName"> & { anbieter: Bestellshop; adresse: string; ohne: string };

const bestelladapter = ({ anbieter, adresse, ohne, ...texte }: Angaben): PspAdapter<ShopZugang, Config> => ({
  ...texte,
  provider: anbieter,
  felder: [
    { name: "adresse", label: "Adresse des Shops", art: "text", config: true, standard: "", hint: adresse },
    ...SHOP_FELDER[anbieter],
    { name: "ausgenommen", label: "Ohne diese Zahlungsarten", art: "text", config: true, standard: OHNE[anbieter], hint: ohne },
  ],
  zugangLesen: shopZugangLesen,
  configSchema: configSchema(anbieter) as unknown as z.ZodType<Config>,
  zugangAusEingabe: (eingabe, config, bisher) => shopZugangAusEingabe(anbieter, config.adresse, eingabe, bisher?.zugang ?? null),
  async pruefen(zugang) {
    try {
      const shop = await shopClientVon(zugang).pruefen();
      return { accountId: zugang.adresse.replace(/^https:\/\//, ""), keyHint: shopHinweis(zugang), hinweise: shop.hinweise };
    } catch (error) {
      throw shopFehler(texte.name, anbieter, error);
    }
  },
  fenster(fetchFrom, now) {
    const dateTo = utcDay(now);
    return { dateFrom: [fetchFrom, dateTo].sort()[0]!, dateTo };
  },
  async holen(zugang, config, { accountId, dateFrom, dateTo, now }) {
    const bestellungen = await alleSeit(zugang, dateFrom);
    const namen = liste(config.ausgenommen);
    const bewegungen = bestellungen.flatMap((b) => bewegungenAus(b, namen, dateFrom, dateTo));
    const input = shopLieferung({
      provider: anbieter,
      format: `${anbieter}-api`,
      name: texte.name,
      konto: accountId,
      von: dateFrom,
      bis: dateTo,
      jetzt: now,
      bewegungen,
      offen: [],
    });
    return {
      input,
      inhalt: input.statement.transactions,
      eintraege: bewegungen.length,
      hinweise: [],
      meldungen: input.statement.warnings,
      leer: input.batch.movements.length === 0 && input.batch.unsupported.length === 0,
    };
  },
  naechsterStart: ({ fetchFrom }, now) => [minusDays(utcDay(now), UEBERLAPP_TAGE), fetchFrom].sort().at(-1)!,
  standNachFehler: "bisher",
});

const ZWECK = "OpenBuch holt bezahlte Bestellungen und Erstattungen als Umsätze auf ein eigenes Verrechnungskonto";
const RECHNUNGEN = "Bestellungen als Rechnungen übernimmst du unter Einstellungen › Webshops.";
const SCHON_DA = "Zahlungen, die OpenBuch schon auf der Bank oder bei PayPal und Stripe findet";

export const BESTELLSHOPS = [
  bestelladapter({
    anbieter: "woocommerce",
    name: "WooCommerce",
    beschreibung: `OpenBuch holt bezahlte Bestellungen, ihre Gebühren und Erstattungen als Umsätze auf ein eigenes Verrechnungskonto, etwa für WooPayments, Klarna oder Mollie. Den Zugang legst du in WooCommerce unter Einstellungen › Erweitert › REST-API mit der Berechtigung „Lesen“ an. ${RECHNUNGEN}`,
    link: { url: "https://woocommerce.com/document/woocommerce-rest-api/", text: "WooCommerce: REST-API" },
    zugangName: "Consumer Key",
    adresse: "Wie im Browser, etwa https://shop.beispiel.de",
    ohne: `Kennungen aus WooCommerce, durch Komma getrennt: ${SCHON_DA}`,
  }),
  bestelladapter({
    anbieter: "shopware",
    name: "Shopware",
    beschreibung: `${ZWECK}, etwa für Klarna oder Mollie. Den Zugang legst du in Shopware unter Einstellungen › System › Integrationen an. ${RECHNUNGEN}`,
    link: { url: "https://docs.shopware.com/de/shopware-6/konfiguration/einstellungen/system/integrationen/", text: "Shopware: Integrationen" },
    zugangName: "Zugangs-ID",
    adresse: "Wie im Browser, etwa https://shop.beispiel.de",
    ohne: `Technische Namen der Zahlungsarten in Shopware, durch Komma getrennt, ein Stern für jeden Rest: ${SCHON_DA}`,
  }),
  bestelladapter({
    anbieter: "epages",
    name: "ePages",
    beschreibung: `${ZWECK}, etwa für Klarna oder Mollie. Den Zugang gibt eine App im Shop mit dem Recht orders_read. ${RECHNUNGEN}`,
    link: { url: "https://developer.epages.com/apps/create-custom-app.html", text: "ePages: eigene App" },
    zugangName: "Token",
    adresse: "Adresse der Schnittstelle, etwa https://shop.beispiel.de/rs/shops/meinshop",
    ohne: `Namen der Zahlungsarten im Shop, durch Komma getrennt, ein Stern für jeden Rest: ${SCHON_DA}`,
  }),
] as const;
