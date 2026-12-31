import { type BasisPoints, type Cents, netOf } from "@haben/core";
import { z } from "zod";
import { anGesamtbetrag, erstattungTeile, rabatteVerteilen, summeInCent, tagAus, verteilen } from "./betrag.ts";
import {
  type Anschrift,
  type Behaelter,
  type Beleg,
  beleg,
  type Bestellung,
  bestellung,
  type Kopf,
  kopf,
  type Preis,
  type Steuern,
  ZEITPUNKTE,
} from "./epages-schema.ts";
import { ZU_VIELE_ZEILEN, zuLang } from "./grenzen.ts";
import { endlos, MAX_SEITEN, ShopApiError, shopHttp, type ShopHttpOptions } from "./http.ts";
import type { ShopAnschrift, ShopBestellung, ShopClient, ShopErstattung, ShopPosition } from "./types.ts";

/*
 * Bestellungen aus ePages, auch als Webshop von Strato, IONOS und Telekom, über die REST-API, nur lesend, mit dem Token einer App mit dem
 * Recht `orders_read` (https://developer.epages.com/apps/).
 *
 * `updatedFrom` und `lastUpdatedOnDate` melden laut Beschreibung geänderte Positionen, Anschriften und Belege, nicht aber, dass eine
 * Bestellung bezahlt oder verschickt wurde. Und den Tag dafür kann ein anderes Programm frei setzen, auch in die Vergangenheit oder Zukunft.
 * Der Abruf liest deshalb jedes Mal die Zeitpunkte aller Bestellungen des letzten Jahres, vergleicht sie mit denen vom letzten Mal (`gesehen`)
 * und holt einzeln nur, was anders ist. Den Stand rückt allein die Uhr des Shops weiter.
 */

export interface EpagesZugang {
  /** Adresse der Schnittstelle: https://<Shop>/rs/shops/<Kennung> */
  adresse: string;
  token: string;
}

const ZURUECK_OHNE_GUTSCHRIFT =
  "Im Shop steht die Bestellung als zurückgeschickt, eine Gutschrift gibt es dort nicht. Hast du Geld erstattet, leg im Shop eine Gutschrift an oder schreib die Korrektur von Hand, und wähle „Erledigt“.";

/** Preis brutto; bei Preisen ohne Steuer kommt sie mit dem Satz dazu, bei einer Bestellung ohne Steuer also nichts */
function bruttoVon(preis: Preis | null | undefined, satz: BasisPoints | null): Cents {
  if (!preis) return 0;
  const cent = summeInCent(preis.amount);
  return preis.taxType.toUpperCase() === "NET" ? Math.round((cent * (10_000 + (satz ?? 0))) / 10_000) : cent;
}

type Roh = Pick<ShopPosition, "id" | "art" | "bezeichnung" | "brutto" | "satz"> & Partial<ShopPosition>;
const position = (roh: Roh): ShopPosition => ({ artikelnummer: "", menge: 1, versand: null, ...roh, steuer: 0 });

/** Versand und Zahlungsart nennen je Steuerklasse nur die Steuer; aus ihr folgt der Teil des Preises. Der letzte bekommt den Rest */
function mitSteuern(roh: Omit<Roh, "brutto" | "satz">, preis: Preis | null | undefined, steuern: Steuern, steuerfrei: boolean): ShopPosition[] {
  if (steuerfrei) return [position({ ...roh, brutto: bruttoVon(preis, 0), satz: 0 })].filter((p) => p.brutto !== 0);
  const saetze = steuern.flatMap((s) =>
    typeof s.taxClass?.percentage === "number" ? [{ satz: Math.round(s.taxClass.percentage * 100), steuer: s.price }] : [],
  );
  const brutto = bruttoVon(preis, saetze[0]?.satz ?? null);
  if (brutto === 0) return [];
  if (saetze.length <= 1) return [position({ ...roh, brutto, satz: saetze[0]?.satz ?? null })];
  const teile = saetze
    .slice(0, -1)
    .map(({ satz, steuer }) => ({ satz, brutto: satz === 0 ? 0 : Math.round((summeInCent(steuer.amount) * (10_000 + satz)) / satz) }));
  const rest = brutto - teile.reduce((s, t) => s + t.brutto, 0);
  return [...teile, { satz: saetze.at(-1)!.satz, brutto: rest }].map((t) => position({ ...roh, ...t }));
}

/** Rabatt über den ganzen Warenkorb, auf die Sätze der Artikel verteilt. Welches Vorzeichen er trägt, sagt die Beschreibung nicht */
function warenkorbrabatt(id: string, preis: Preis | null | undefined, waren: readonly ShopPosition[]): ShopPosition[] {
  const saetze = [...new Set(waren.map((p) => p.satz))];
  const jeSatz = saetze.map((satz) => waren.filter((p) => p.satz === satz).reduce((s, p) => s + p.brutto, 0));
  const betrag = -Math.abs(bruttoVon(preis, saetze[0] ?? null));
  return verteilen(betrag, jeSatz)
    .map((brutto, i) => position({ id, art: "artikel", bezeichnung: "Rabatt", brutto, satz: saetze[i]! }))
    .filter((p) => p.brutto !== 0);
}

/** Positionen einer Bestellung oder Gutschrift nach allen Rabatten; `nebenkosten` sind Versand und Zahlungsart */
function positionenAus(b: Behaelter, nebenkosten: readonly ShopPosition[], steuerfrei: boolean): ShopPosition[] {
  const waren = b.productLineItems.map((z) => {
    const satz = steuerfrei ? 0 : typeof z.taxClass?.percentage === "number" ? Math.round(z.taxClass.percentage * 100) : null;
    const brutto = bruttoVon(z.lineItemPrice, satz) - Math.abs(bruttoVon(z.lineItemCouponDiscount, satz));
    const bezeichnung = [z.name, z.variationString].filter(Boolean).join(", ") || "Artikel";
    return {
      produkt: z.productId,
      ...position({ id: z.lineItemId, art: "artikel", bezeichnung, artikelnummer: z.sku, menge: z.quantity?.amount || 1, brutto, satz }),
    };
  });
  const einziger = steuerfrei ? 0 : new Set(waren.map((p) => p.satz)).size === 1 ? waren[0]!.satz : null;
  const extra = (art: string, satz: BasisPoints | null) => (z: { name: string; lineItemPrice?: Preis | null | undefined }, i: number) =>
    position({ id: `${art}-${i}`, art: "gebuehr", bezeichnung: z.name || "Gebühr", brutto: bruttoVon(z.lineItemPrice, satz), satz });
  const pfand = b.deposits.map((z, i) => {
    const ware = waren.find((p) => z.lineItemProductGuid && (p.id === z.lineItemProductGuid || p.produkt === z.lineItemProductGuid));
    return extra("pfand", ware?.satz ?? einziger)(z, i);
  });
  // Steht der Gutschein schon an den Artikeln, ist die eigene Zeile nur ihre Summe
  const jeArtikel = b.productLineItems.some((z) => z.lineItemCouponDiscount);
  const ohneRabatt = waren.map(({ produkt: _produkt, ...p }) => p);
  return [
    ...ohneRabatt,
    ...pfand,
    ...b.ecoParticipations.map(extra("entsorgung", einziger)),
    ...b.shippingOptions.map(extra("option", nebenkosten.find((p) => p.art === "versand")?.satz ?? einziger)),
    ...nebenkosten,
    ...(jeArtikel ? [] : warenkorbrabatt("gutschein", b.couponLineItem?.lineItemPrice, ohneRabatt)),
    ...warenkorbrabatt("rabatt", b.basketDiscount?.lineItemPrice, ohneRabatt),
  ];
}

/** Maßgeblich ist die Steuer der Bestellung; passen die Sätze nicht zu ihr, bleiben sie offen, und ein Mensch entscheidet */
function mitSteuerDerBestellung(positionen: ShopPosition[], gesamt: Cents): ShopPosition[] {
  if (gesamt === 0) return positionen;
  const mit = positionen.map((p) => ({ ...p, steuer: p.satz === null ? 0 : p.brutto - netOf(p.brutto, p.satz, "brutto") }));
  if (mit.some((p) => p.satz === null)) return mit;
  const abweichung = Math.abs(mit.reduce((s, p) => s + p.steuer, 0) - gesamt);
  return abweichung <= mit.length ? mit : mit.map((p) => ({ ...p, satz: null }));
}

const anschriftAus = (a: Anschrift | null | undefined): ShopAnschrift => ({
  name: [a?.firstName, a?.lastName].filter(Boolean).join(" "),
  firma: a?.company ?? "",
  strasse: a?.street ?? "",
  zusatz: [a?.streetDetails, a?.addressExtension].filter(Boolean).join(", "),
  plz: a?.zipCode ?? "",
  ort: a?.city ?? "",
  land: (a?.country ?? "").toUpperCase(),
});

function gutschriftAus(g: Beleg, positionen: ShopPosition[], steuerfrei: boolean): ShopErstattung {
  const brutto = Math.abs(summeInCent(g.lineItemContainer.grandTotal.amount));
  const satz = steuerfrei ? 0 : (positionen.find((p) => p.art === "versand")?.satz ?? null);
  const preis = g.lineItemContainer.shippingPrice;
  const versand = preis ? [position({ id: "versand", art: "versand", bezeichnung: "Versand", brutto: bruttoVon(preis, satz), satz })] : [];
  const teile = rabatteVerteilen(positionenAus(g.lineItemContainer, versand, steuerfrei)).map((p) => ({ satz: p.satz, brutto: Math.abs(p.brutto) }));
  return {
    id: `gutschrift-${g.documentNumber}`,
    datum: tagAus(g.issueDate ?? g.creationDate),
    brutto,
    grund: `Gutschrift ${g.documentNumber}`,
    teile: erstattungTeile(brutto, teile, positionen),
  };
}

/** Artikel, Pfand und Zuschläge gibt es je Bestellung nur wenige; ein Shop, der Unmengen schickt, hielte den Server auf */
const zuGross = (b: Bestellung, belege: readonly Beleg[]): boolean =>
  zuLang(belege, b.shippingData?.taxes ?? [], b.paymentData?.taxes ?? []) ||
  [b.lineItemContainer, ...belege.map((g) => g.lineItemContainer)].some((c) => zuLang(c.productLineItems, c.deposits, c.ecoParticipations, c.shippingOptions));

function geldVon(b: Bestellung, belege: readonly Beleg[]): Pick<ShopBestellung, "brutto" | "positionen" | "erstattungen"> {
  const brutto = summeInCent(b.grandTotal);
  // Die Steuerklasse sagt nur, was gelten würde: Einem Unternehmen in der EU oder einem Kunden im Drittland berechnet der Shop trotzdem keine
  const steuerfrei = summeInCent(b.totalTax) === 0;
  const art = b.paymentData?.paymentMethod;
  const nebenkosten = [
    ...mitSteuern(
      { id: "versand", art: "versand", bezeichnung: b.shippingData?.shippingMethod?.name || "Versand", versand: true },
      b.shippingData?.price ?? b.lineItemContainer.shippingPrice,
      b.shippingData?.taxes ?? [],
      steuerfrei,
    ),
    ...mitSteuern({ id: "zahlungsart", art: "gebuehr", bezeichnung: art?.name || "Zahlungsart" }, b.paymentData?.price, b.paymentData?.taxes ?? [], steuerfrei),
  ];
  const positionen = anGesamtbetrag(
    mitSteuerDerBestellung(rabatteVerteilen(positionenAus(b.lineItemContainer, nebenkosten, steuerfrei)), summeInCent(b.totalTax)).filter(
      (p) => p.brutto !== 0 || p.art === "artikel",
    ),
    brutto,
  );
  return { brutto, positionen, erstattungen: belege.filter((g) => g.documentType === "CreditNote").map((g) => gutschriftAus(g, positionen, steuerfrei)) };
}

function bestellungAus(b: Bestellung, belege: readonly Beleg[], geaendertAm: string): ShopBestellung {
  const problem = zuGross(b, belege) ? ZU_VIELE_ZEILEN : undefined;
  const geld = problem ? { brutto: summeInCent(b.grandTotal), positionen: [], erstattungen: [] } : geldVon(b, belege);
  const art = b.paymentData?.paymentMethod;
  const lieferung = b.shippingAddress ? anschriftAus(b.shippingAddress) : null;
  const geliefert = b.dispatchedOn ?? b.deliveredOn;
  return {
    id: b.orderId,
    nummer: b.orderNumber || b.orderId,
    waehrung: b.currencyId.toUpperCase(),
    ...geld,
    bestelltAm: tagAus(b.creationDate),
    bezahltAm: b.paidOn ? tagAus(b.paidOn) : null,
    geliefertAm: geliefert ? tagAus(geliefert) : null,
    storniert: Boolean(b.rejectedOn),
    test: false,
    zahlungsart: { id: art?.providerName || art?.name || "", name: art?.name ?? "" },
    zahlungsreferenz: b.paymentData?.transactionId ?? "",
    mitGutschein: 0,
    gebuehr: 0,
    email: b.billingAddress?.emailAddress ?? "",
    ustId: (b.billingAddress?.vatId ?? "").replaceAll(/\s/g, "").toUpperCase(),
    rechnung: anschriftAus(b.billingAddress),
    lieferung: lieferung?.land ? lieferung : null,
    ...(b.returnedOn && geld.erstattungen.length === 0 ? { hinweis: ZURUECK_OHNE_GUTSCHRIFT } : {}),
    ...(problem ? { problem } : {}),
    geaendertAm,
  };
}

const JE_LISTE = 100;
/** So viele Bestellungen holt eine Seite einzeln */
const JE_SEITE = 50;
/** Ein Zeitraum darf höchstens ein Jahr umfassen */
const ZEITRAUM_MS = 364 * 86_400_000;

const seiteVon = <T extends z.ZodType>(item: T) => z.looseObject({ results: z.number(), items: z.array(item) });

/** Zeitpunkte einer Bestellung, aus denen OpenBuch etwas liest, kurz geschrieben: Ist einer anders, hat sich etwas geändert */
const abdruckVon = (k: Kopf): string => ZEITPUNKTE.map((name) => (k[name] ? Date.parse(k[name]).toString(36) : "")).join(".");

interface Eintrag {
  id: string;
  abdruck: string;
  /** Letzte Änderung nach der Uhr des Shops, nie nach dem Beginn des Abrufs */
  geaendert: string;
}

export interface EpagesOptionen extends ShopHttpOptions {
  /** Abdrucke aus früheren Abrufen (`ShopSeite.gesehen`); leer beim ersten */
  gesehen?: ReadonlyMap<string, string>;
}

export function epagesClient({ adresse, token }: EpagesZugang, { gesehen = new Map(), ...optionen }: EpagesOptionen = {}): ShopClient {
  const menge = { bytes: 0 };
  const json = shopHttp({ ...optionen, menge });
  const jetzt = optionen.now ?? Date.now;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.epages.v1+json" };
  // Eine Liste je Client, also je Abruf: Die Seiten danach nehmen daraus, was noch offen ist
  const abruf: { liste?: { offen: Eintrag[]; unveraendert: Eintrag[] } } = {};

  const holen = async <T>(pfad: string, schema: z.ZodType<T>): Promise<T> => {
    const { daten } = await json(`${adresse}${pfad}`, { headers }, schema).catch((error: unknown) => {
      if (error instanceof ShopApiError && (error.status === 401 || error.status === 403))
        throw new ShopApiError(
          "Der Shop lehnt das Token ab. Prüf, ob es vollständig ist, die App das Recht orders_read hat und im Shop noch installiert ist.",
          403,
        );
      throw error;
    });
    return daten;
  };

  async function alle<T>(pfad: string, filter: Record<string, string>, item: z.ZodType<T>): Promise<T[]> {
    const gefunden: T[] = [];
    // let: Seite der Liste
    for (let page = 1; page <= MAX_SEITEN; page++) {
      const query = new URLSearchParams({ ...filter, page: String(page), resultsPerPage: String(JE_LISTE) });
      const { results, items } = await holen(`${pfad}?${query}`, seiteVon(item));
      if (items.length > JE_LISTE) throw endlos();
      gefunden.push(...items);
      if (items.length === 0 || page * JE_LISTE >= results) return gefunden;
    }
    throw endlos();
  }

  /** Alle Bestellungen seit einem Jahr vor `seit`, dazu ältere mit neuen Belegen: was zu holen ist, nach der Uhr des Shops, und der Rest */
  async function liste(seit: string) {
    const ende = jetzt();
    const koepfe = new Map<string, Kopf>();
    // let: Anfang des Zeitraums; mehr als zwei gibt es nur beim ersten Abruf weit zurück
    for (let von = Math.min(Date.parse(seit), ende) - ZEITRAUM_MS; von < ende; von += ZEITRAUM_MS) {
      const bis = Math.min(von + ZEITRAUM_MS, ende);
      // Mit festem Ende verschiebt eine neue Bestellung die Seiten nicht; die Grenzen selbst zählen laut Beschreibung nicht mit
      const filter = { createdAfter: new Date(von - 1000).toISOString(), createdBefore: new Date(bis + 1000).toISOString() };
      for (const k of await alle("/orders", filter, kopf)) koepfe.set(k.orderId, k);
    }
    const gemeldet = await alle("/orders", { updatedFrom: seit }, kopf);
    for (const k of gemeldet) koepfe.set(k.orderId, k);
    // Ältere Fassungen nennen den Zeitpunkt nicht, zu dem ein Beleg dazukam: Am Abdruck sähe man es nicht
    const ohneZeit = new Set(gemeldet.filter((k) => !k.lastUpdatedOnDate).map((k) => k.orderId));
    const beginnt = gesehen.size === 0;
    const neuer = (k: Kopf) => ZEITPUNKTE.some((name) => Date.parse(k[name] ?? "") >= Date.parse(seit));
    const zuHolen = (k: Kopf) => ohneZeit.has(k.orderId) || (beginnt ? neuer(k) : gesehen.get(k.orderId) !== abdruckVon(k));
    const eintrag = (k: Kopf): Eintrag => ({
      ...{ id: k.orderId, abdruck: abdruckVon(k) },
      geaendert: new Date(Math.min(Date.parse(k.lastUpdatedOnDate ?? "") || Date.parse(k.creationDate), ende)).toISOString(),
    });
    const alles = [...koepfe.values()];
    return {
      offen: alles
        .filter(zuHolen)
        .map(eintrag)
        .toSorted((a, b) => Date.parse(a.geaendert) - Date.parse(b.geaendert)),
      unveraendert: beginnt ? alles.filter((k) => !zuHolen(k)).map(eintrag) : [],
    };
  }

  async function eine({ id, geaendert }: Eintrag): Promise<ShopBestellung> {
    const pfad = `/orders/${encodeURIComponent(id)}`;
    const b = await holen(pfad, bestellung);
    // Eine Gutschrift gibt es nur zu etwas Bezahltem
    const belege = b.paidOn ? await alle(`${pfad}/documents`, { includePdf: "false" }, beleg) : [];
    return bestellungAus(b, belege, geaendert);
  }

  return {
    async pruefen() {
      const { items } = await holen("/orders?resultsPerPage=1", seiteVon(kopf));
      return { name: new URL(adresse).hostname, waehrung: items[0]?.currencyId.toUpperCase() ?? "", hinweise: [] };
    },
    async seite(seit) {
      abruf.liste ??= await liste(seit);
      menge.bytes = 0;
      const { offen, unveraendert } = abruf.liste;
      const seite = offen.slice(0, JE_SEITE);
      const bestellungen: ShopBestellung[] = [];
      for (const e of seite) bestellungen.push(await eine(e));
      const rest = offen.slice(JE_SEITE);
      abruf.liste = { offen: rest, unveraendert: [] };
      const letzte = seite.at(-1)?.geaendert;
      return {
        bestellungen,
        // Eine längst geänderte, die erst jetzt bezahlt ist, stellt ihn nicht zurück
        bis: letzte === undefined ? null : Date.parse(letzte) > Date.parse(seit) ? letzte : seit,
        weitere: rest.length > 0,
        gesehen: new Map([...unveraendert, ...seite].map((e) => [e.id, e.abdruck])),
      };
    },
  };
}
