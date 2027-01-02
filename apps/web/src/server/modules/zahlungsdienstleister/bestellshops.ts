import {
  neueErstattungen,
  ShopApiError,
  type ShopAnbieter,
  type ShopBestellung,
  type ShopBewegung,
  type ShopErstattung,
  shopLieferung,
  type ShopSeite,
  shopSeiten,
} from "@haben/import";
import { z } from "zod";
import { formatEuro } from "@haben/core";
import { formatDate } from "../../../lib/format.ts";
import { berlinTimestamp } from "../bank/index.ts";
import type { Fenster, PspAdapter } from "./adapter.ts";
import { deutschesFenster } from "./deutsches-fenster.ts";
import { minusDays, utcDay } from "./regeln.ts";
import { type BekannteBewegung, bekannteBewegungen, gesehenLaden, gesehenMerken, shopVerbindung } from "./shop-gesehen.ts";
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

/** Erstattungen einer Bestellung, die aufs Konto gehören: die neuen, und die schon übernommenen mit demselben Betrag, an denen sich nichts ändert */
function erstattungenAus(b: ShopBestellung, bekannt: readonly BekannteBewegung[]): { zeigen: ShopErstattung[]; unklar: ShopErstattung[] } {
  const vorher = bekannt.filter((m) => m.art === "refund").map((m) => ({ id: m.id.replace(/^refund-/, ""), brutto: -m.betrag }));
  const { neu, unklar } = neueErstattungen(vorher, b.erstattungen);
  return { zeigen: b.erstattungen.filter((e) => neu.includes(e) || vorher.some((v) => v.id === e.id && v.brutto === e.brutto)), unklar };
}

/** Umsätze einer Bestellung; eine ohne Zahlung oder mit ausgenommener Zahlungsart bleibt aus */
function bewegungenAus(b: ShopBestellung, erstattungen: readonly ShopErstattung[]): ShopBewegung[] {
  const gemeinsam = { waehrung: b.waehrung, gegenpartei: b.rechnung.firma || b.rechnung.name || `Bestellung ${b.nummer}`, bestellung: b.id };
  const zahlung: ShopBewegung = {
    ...gemeinsam,
    id: b.id,
    art: "payment",
    datum: b.bezahltAm!,
    zeit: `${b.bezahltAm}T12:00:00Z`,
    brutto: b.brutto,
    gebuehr: b.gebuehr,
    zweck: [`Bestellung ${b.nummer}`, b.zahlungsreferenz].filter(Boolean).join(" · "),
    typ: b.zahlungsart.name || "Zahlung",
  };
  const zurueck = erstattungen.map(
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
  return [zahlung, ...zurueck].filter((u) => u.brutto !== 0);
}

const unklarText = (b: ShopBestellung, e: ShopErstattung): string =>
  `Bestellung ${b.nummer}: Der Shop nennt ${formatEuro(e.brutto)} als erstattet, sagt aber nicht, ob sie in einer anderen Erstattung schon stecken. Auf dem Verrechnungskonto stehen sie nicht. Entscheide unter Einstellungen › Webshops.`;

/** Je Seite 50 Bestellungen. Nur die ganze Liste zeigt alle Zahlungen eines Zeitraums, deshalb ist hier mehr erlaubt als je Lauf im Modul shops */
const MAX_SEITEN = 500;
const MAX_BESTELLUNGEN = 25_000;
/**
 * ePages erlaubt 6.000 Anfragen je Stunde, eine bezahlte Bestellung braucht zwei, und der Abgleich der Bestellungen braucht auch welche. Mehr
 * als 1.000 holt ein Abruf deshalb nicht; was er gelesen hat, merkt er sich, der nächste macht dort weiter.
 */
const EPAGES_SEITEN = 20;

interface Gelesen {
  bewegungen: ShopBewegung[];
  hinweise: string[];
  gesehen: Map<string, string>;
  /** Warum der Abruf vorher aufhörte; null: Er ist durch */
  unfertig: string | null;
}

type Quelle = { provider: Bestellshop; accountId: string; verbindung: { id: string; abrufStart: string } };

async function lesen(
  zugang: ShopZugang,
  namen: readonly string[],
  { dateFrom, dateTo }: Fenster,
  { provider, accountId, verbindung }: Quelle,
): Promise<Gelesen> {
  const client = shopClientVon(zugang, await gesehenLaden({ pspConnectionId: verbindung.id }));
  const konto = await bekannteBewegungen(provider, accountId);
  const [bewegungen, hinweise] = [new Map<string, ShopBewegung[]>(), new Map<string, string[]>()];
  const gesehen = new Map<string, string>();
  const ergebnis = (unfertig: string | null): Gelesen => ({
    bewegungen: [...bewegungen.values()].flat(),
    hinweise: [...hinweise.values()].flat(),
    gesehen,
    unfertig,
  });
  const aufnehmen = (b: ShopBestellung) => {
    if (b.bezahltAm === null || b.test || ausgenommen(namen, b.zahlungsart.id)) return;
    const bekannt = konto.get(b.id) ?? [];
    const { zeigen, unklar } = erstattungenAus(b, bekannt);
    // Auch eine Zahlung vor dem Fenster, die der Shop erst jetzt nennt; was von dort schon übernommen ist, bleibt aus
    const fehlt = (u: ShopBewegung) => u.datum >= verbindung.abrufStart && !bekannt.some((m) => m.id === u.id);
    bewegungen.set(
      b.id,
      bewegungenAus(b, zeigen).filter((u) => u.datum <= dateTo && (u.datum >= dateFrom || fehlt(u))),
    );
    hinweise.set(
      b.id,
      unklar.filter((e) => e.datum >= verbindung.abrufStart).map((e) => unklarText(b, e)),
    );
  };
  const zuViele = () => new ShopApiError(`Seit dem ${formatDate(dateFrom)} sind mehr als 25.000 Bestellungen geändert. Setz den Start des Abrufs später.`, 200);
  // let: zählt die Seiten
  let nr = 0;
  // let: die letzte gelesene; nennt sie nach der letzten erlaubten noch weitere, fehlt etwas
  let letzte: ShopSeite | null = null;
  try {
    for await (const seite of shopSeiten(client, `${minusDays(dateFrom, 1)}T00:00:00.000Z`, MAX_SEITEN)) {
      for (const b of seite.bestellungen) aufnehmen(b);
      for (const [id, abdruck] of seite.gesehen ?? []) gesehen.set(id, abdruck);
      if (bewegungen.size > MAX_BESTELLUNGEN) throw zuViele();
      letzte = seite;
      if (seite.gesehen && seite.weitere && ++nr >= EPAGES_SEITEN)
        return ergebnis(
          "OpenBuch hat einen Teil der Bestellungen gelesen, denn der Shop begrenzt die Anfragen je Stunde. Der nächste Abruf macht dort weiter.",
        );
    }
  } catch (error) {
    if (!(error instanceof ShopApiError) || gesehen.size === 0) throw error;
    return ergebnis(`OpenBuch hat einen Teil der Bestellungen gelesen, der nächste Abruf macht dort weiter. ${error.message}`);
  }
  if (letzte?.weitere) throw zuViele();
  return ergebnis(null);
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
  fenster: deutschesFenster,
  async holen(zugang, config, { accountId, dateFrom, dateTo, now }) {
    const quelle = { provider: anbieter, accountId, verbindung: await shopVerbindung(anbieter, accountId) };
    const { bewegungen, hinweise, gesehen, unfertig } = await lesen(zugang, liste(config.ausgenommen), { dateFrom, dateTo }, quelle);
    const lieferung = shopLieferung({
      provider: anbieter,
      format: `${anbieter}-api`,
      name: texte.name,
      konto: accountId,
      von: [dateFrom, ...bewegungen.map((u) => u.datum)].sort()[0]!,
      bis: dateTo,
      jetzt: now,
      abgerufen: berlinTimestamp(now),
      bewegungen,
      // Hält den Zeitraum offen, bis alles gelesen ist
      offen: unfertig === null ? [] : [{ bookingDate: dateFrom, reason: "Noch nicht alle Bestellungen des Shops gelesen." }],
    });
    // Die Quelle gilt ab dem gewählten Start, nicht erst ab der ersten Zahlung: Eine frühere kann in einem späteren Teil kommen
    const input = { ...lieferung, fetchFrom: quelle.verbindung.abrufStart };
    return {
      input,
      inhalt: input.statement.transactions,
      eintraege: bewegungen.length,
      hinweise: [...hinweise, ...(unfertig === null ? [] : [unfertig])],
      meldungen: input.statement.warnings,
      leer: input.batch.movements.length === 0 && input.batch.unsupported.length === 0,
      unfertig: unfertig !== null,
      gespeichert: async () => {
        await gesehenMerken(`system:${anbieter}abruf`, { pspConnectionId: quelle.verbindung.id }, gesehen);
        return [];
      },
    };
  },
  naechsterStart: ({ fetchFrom }, now, { unfertig }) => (unfertig ? fetchFrom : [minusDays(utcDay(now), UEBERLAPP_TAGE), fetchFrom].sort().at(-1)!),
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
