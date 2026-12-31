import { z } from "zod";
import { anGesamtbetrag, erstattungTeile, rabatteVerteilen, summeInCent, tagAus } from "./betrag.ts";
import { erstattungenVereinen } from "./erstattungen.ts";
import { ZU_VIELE_ZEILEN, zuLang } from "./grenzen.ts";
import { endlos, MAX_SEITEN, ShopApiError, type ShopHttpOptions } from "./http.ts";
import { type ShopwareZugang, shopwareHttp } from "./shopware-http.ts";
import { type Anschrift, type Bestellung, bestellung, nurKennung, type Preis, type Verlauf, verlauf, type Zahlung, type Zeile } from "./shopware-schema.ts";
import type { ShopAnschrift, ShopBestellung, ShopClient, ShopErstattung, ShopPosition } from "./types.ts";

/*
 * Bestellungen aus Shopware 6 (ab 6.5.7, selbst betrieben oder Cloud) über die Admin API, nur lesend. Der Zustand einer Zahlung steht nicht
 * an der Bestellung, sondern an ihren Transaktionen, und eine Änderung dort ändert die Bestellung nicht: Der Abruf fragt deshalb nach
 * Änderungen an beiden. Den Tag der Zahlung nennt nur der Verlauf der Zustände (`state-machine-history`).
 */

const ERSTATTET = new Set(["refunded", "refunded_partially"]);
const VERSCHICKT = new Set(["shipped", "returned", "returned_partially"]);
const ERSTATTUNG_OHNE_BETRAG =
  "Im Shop ist ein Teil der Bestellung erstattet, den Betrag nennt er nicht. Schreib die Korrektur zur Rechnung von Hand und wähle „Erledigt“.";
const NIE_GANZ_BEZAHLT =
  "Im Shop ist etwas erstattet, aber nirgends steht, dass die Bestellung vorher ganz bezahlt war. OpenBuch übernimmt sie deshalb nicht. Prüf im Shop, was der Kunde gezahlt hat, und buche es von Hand.";
/** Shopware gibt diese Rechte nicht mit „Rückerstattungen: Ansehen“, sie stehen nur unter „Detaillierte Privilegien“ */
const RECHTE_ERSTATTUNG = "order_transaction_capture:read, order_transaction_capture_refund:read und order_transaction_capture_refund_position:read";

const erstattungenVon = (b: Bestellung) => b.transactions.flatMap((t) => t.captures.flatMap((c) => c.refunds));

const positiv = (text: string): string => text.replace(/^-/, "");

/** Teile eines Preises je Satz, brutto. Mehrere gibt es bei Rabatten und Versandkosten über Ware mit verschiedenen Sätzen */
function teileVon(p: Preis, taxStatus: string): { satz: number; brutto: number; steuer: number }[] {
  const steuern = taxStatus === "tax-free" ? [] : p.calculatedTaxes;
  const netto = taxStatus === "net";
  if (steuern.length <= 1) {
    const steuer = steuern[0]?.tax ?? "0";
    return [{ satz: Math.round((steuern[0]?.taxRate ?? 0) * 100), brutto: summeInCent(p.totalPrice, ...(netto ? [steuer] : [])), steuer: summeInCent(steuer) }];
  }
  return steuern.map((s) => ({ satz: Math.round(s.taxRate * 100), brutto: summeInCent(s.price, ...(netto ? [s.tax] : [])), steuer: summeInCent(s.tax) }));
}

/** Ob verschickt wird, sagt Shopware am Artikel, bis 6.7 in `states`, danach in `productType`; eigene Positionen sagen nichts */
function versandAus({ states, payload }: Zeile): boolean | null {
  if (states.includes("is-physical") || payload?.productType === "physical") return true;
  return states.includes("is-download") || payload?.productType === "digital" ? false : null;
}

function positionenAus(b: Bestellung, zeilen: readonly Zeile[], brutto: number): ShopPosition[] {
  const waren = zeilen.flatMap((z) => {
    const teile = teileVon(z.price, b.taxStatus);
    return teile.map(
      (teil): ShopPosition => ({
        ...{ id: z.id, art: "artikel", bezeichnung: z.label || "Artikel", artikelnummer: z.payload?.productNumber ?? "" },
        ...{ menge: teile.length === 1 ? z.quantity : 1, ...teil, versand: versandAus(z) },
      }),
    );
  });
  const porto = teileVon(b.shippingCosts, b.taxStatus).map(
    (teil): ShopPosition => ({ id: "versand", art: "versand", bezeichnung: "Versand", artikelnummer: "", menge: 1, ...teil, versand: true }),
  );
  return anGesamtbetrag(
    rabatteVerteilen([...waren, ...porto]).filter((p) => p.brutto !== 0 || p.art === "artikel"),
    brutto,
  );
}

const anschriftAus = (a: Anschrift | null | undefined): ShopAnschrift | null =>
  a
    ? {
        name: [a.firstName, a.lastName].filter(Boolean).join(" "),
        firma: a.company,
        strasse: a.street,
        zusatz: [a.department, a.additionalAddressLine1, a.additionalAddressLine2].filter(Boolean).join(", "),
        plz: a.zipcode,
        ort: a.city,
        land: (a.country?.iso ?? "").toUpperCase(),
      }
    : null;

/** Wann etwas zuletzt in diesen Zustand kam; ohne Verlauf der Zeitpunkt der letzten Änderung, solange der Zustand noch gilt */
type Wechsel = (id: string, zustand: string) => string | null;

/** Je Rückzahlung eine Erstattung mit den Sätzen der Positionen; hat sie keine, zählt die Steuer im Betrag */
function ausRueckzahlungen(b: Bestellung, zahlungen: readonly Zahlung[], positionen: ShopPosition[], wann: Wechsel): ShopErstattung[] {
  const satzVon = (id: string | null | undefined) => positionen.find((p) => p.id === id)?.satz ?? null;
  return zahlungen
    .flatMap((t) => t.captures.flatMap((c) => c.refunds))
    .filter((r) => r.stateMachineState === "completed")
    .map((r) => {
      const brutto = summeInCent(positiv(r.amount.totalPrice));
      const jePosition = r.positions.map((p) => ({ satz: satzVon(p.orderLineItemId), brutto: summeInCent(positiv(p.amount.totalPrice)) }));
      const jeSatz = teileVon(r.amount, b.taxStatus).map((t) => ({ satz: r.amount.calculatedTaxes.length > 0 ? t.satz : null, brutto: Math.abs(t.brutto) }));
      const datum = tagAus(wann(r.id, "completed") ?? r.updatedAt ?? r.createdAt);
      const grund = r.reason || r.positions.map((p) => p.reason).filter(Boolean)[0] || "";
      return { id: r.id, datum, brutto, grund, teile: erstattungTeile(brutto, jePosition.length > 0 ? jePosition : jeSatz, positionen) };
    })
    .filter((e) => e.brutto > 0);
}

/** Eine Gutschrift nach der Zahlung ist in Shopware eine negative Position der Bestellung */
function ausGutschriften(b: Bestellung, gutschriften: readonly Zeile[]): ShopErstattung[] {
  return gutschriften.map((z) => {
    const teile = teileVon(z.price, b.taxStatus).map(({ satz, brutto }) => ({ satz, brutto: -brutto }));
    return { id: z.id, datum: tagAus(z.createdAt), brutto: teile.reduce((s, t) => s + t.brutto, 0), grund: z.label, teile };
  });
}

function letzter(zeiten: (string | null | undefined)[]): string | null {
  const gueltig = zeiten.filter((zeit) => typeof zeit === "string");
  return gueltig.toSorted((a, z) => Date.parse(a) - Date.parse(z)).at(-1) ?? null;
}

/** Jeder Zeitpunkt, nach dem der Abruf filtert (`AENDERUNGEN`) */
const geaendertAm = (b: Bestellung): string =>
  letzter([b, ...b.deliveries, ...b.transactions, ...erstattungenVon(b)].flatMap((e) => [e.createdAt, e.updatedAt]))!;

/** Erstatten lässt sich auch eine Anzahlung: Ganz bezahlt war eine erstattete Zahlung nur, wenn der Verlauf es sagt */
const ganzBezahlt = (b: Bestellung, wann: Wechsel): Zahlung[] =>
  b.transactions.filter((t) => t.stateMachineState === "paid" || (ERSTATTET.has(t.stateMachineState) && wann(t.id, "paid") !== null));

const bezahltAm = (zahlungen: readonly Zahlung[], wann: Wechsel): string | null =>
  letzter(zahlungen.map((t) => wann(t.id, "paid") ?? t.updatedAt ?? t.createdAt));

/** Eine Lieferung mit negativen Kosten ist ein Rabatt auf den Versand und wird nie verschickt */
function geliefertAm(b: Bestellung, wann: Wechsel): string | null {
  const lieferungen = b.deliveries.filter((l) => l.stateMachineState !== "cancelled" && summeInCent(l.shippingCosts.totalPrice) >= 0);
  if (lieferungen.length === 0) return b.stateMachineState === "completed" ? (wann(b.id, "completed") ?? b.updatedAt ?? null) : null;
  if (!lieferungen.every((l) => VERSCHICKT.has(l.stateMachineState))) return null;
  return letzter(lieferungen.map((l) => wann(l.id, "shipped") ?? l.updatedAt ?? l.createdAt));
}

type Ganz = Pick<ShopErstattung, "id" | "datum">;

/** Viele Zahlungserweiterungen setzen nur den Zustand: „erstattet“ heißt dann alles, was noch fehlt */
function alleErstattungen(brutto: number, rueckzahlungen: ShopErstattung[], gutschriften: ShopErstattung[], positionen: ShopPosition[], ganz: Ganz | null) {
  const genannt = erstattungenVereinen(rueckzahlungen, gutschriften);
  if (!ganz) return genannt;
  const summe = (liste: ShopErstattung[]) => liste.reduce((s, e) => s + e.brutto, 0);
  // Ist alles erstattet, steht die Summe fest, und Gutschriften darüber hinaus stecken in den Rückzahlungen
  const sicher = (summe(genannt) > brutto ? rueckzahlungen : genannt).map(({ unklar: _unklar, ...e }) => e);
  const rest = brutto - summe(sicher);
  if (rest <= 0) return sicher;
  return [...sicher, { ...ganz, brutto: rest, grund: "", teile: erstattungTeile(rest, sicher.length === 0 ? positionen : [], positionen) }];
}

function geldVon(b: Bestellung, wann: Wechsel): Pick<ShopBestellung, "brutto" | "positionen" | "erstattungen"> & { ohneBetrag: boolean } {
  const zahlungen = ganzBezahlt(b, wann);
  const bezahlt = bezahltAm(zahlungen, wann);
  const oberste = b.lineItems.filter((z) => !z.parentId);
  // Was vor der Zahlung gutgeschrieben wurde, ist ein Rabatt; danach hat der Kunde den ganzen Betrag schon bezahlt
  const spaeter = new Set(oberste.filter((z) => z.type === "credit" && bezahlt !== null && Date.parse(z.createdAt) > Date.parse(bezahlt)));
  const gutschriften = ausGutschriften(b, [...spaeter]);
  const brutto = summeInCent(b.amountTotal) + gutschriften.reduce((s, e) => s + e.brutto, 0);
  const positionen = positionenAus(
    b,
    oberste.filter((z) => !spaeter.has(z)),
    brutto,
  );
  // Neben einer erstatteten Zahlung kann eine zweite gelten, etwa nach einem Wechsel der Zahlungsart
  const letzte = zahlungen.every((t) => t.stateMachineState === "refunded") ? zahlungen.at(-1) : undefined;
  const ganz = letzte ? { id: `rest-${letzte.id}`, datum: tagAus(wann(letzte.id, "refunded") ?? letzte.updatedAt ?? letzte.createdAt) } : null;
  const erstattungen = alleErstattungen(brutto, ausRueckzahlungen(b, zahlungen, positionen, wann), gutschriften, positionen, ganz);
  return { brutto, positionen, erstattungen, ohneBetrag: erstattungen.length === 0 && zahlungen.some((t) => t.stateMachineState === "refunded_partially") };
}

/** Teile, die es je Bestellung nur wenige Male gibt; ein Shop, der Unmengen schickt, hielte den Server auf */
const zuGross = (b: Bestellung): boolean =>
  zuLang(
    b.lineItems.flatMap((z) => [z, ...z.price.calculatedTaxes]),
    b.shippingCosts.calculatedTaxes,
    b.deliveries,
    b.transactions.flatMap((t) => [t, ...t.captures]),
    erstattungenVon(b).flatMap((r) => [r, ...r.positions, ...r.amount.calculatedTaxes]),
  );

function bestellungAus(b: Bestellung, wann: Wechsel): ShopBestellung {
  const zahlungen = ganzBezahlt(b, wann);
  const bezahlt = bezahltAm(zahlungen, wann);
  const problem = zuGross(b)
    ? ZU_VIELE_ZEILEN
    : bezahlt === null && b.transactions.some((t) => ERSTATTET.has(t.stateMachineState))
      ? NIE_GANZ_BEZAHLT
      : undefined;
  const { ohneBetrag, ...geld } = problem ? { brutto: summeInCent(b.amountTotal), positionen: [], erstattungen: [], ohneBetrag: false } : geldVon(b, wann);
  const letzte = (zahlungen.length > 0 ? zahlungen : b.transactions).toSorted((a, z) => Date.parse(a.createdAt) - Date.parse(z.createdAt)).at(-1);
  const geliefert = geliefertAm(b, wann);
  const rechnung = anschriftAus(b.billingAddress);
  const kunde = b.orderCustomer;
  const zahlungsart = letzte?.paymentMethod?.translated?.name || letzte?.paymentMethod?.name || "";
  return {
    id: b.id,
    nummer: b.orderNumber || b.id,
    waehrung: b.currency.isoCode.toUpperCase(),
    ...geld,
    bestelltAm: tagAus(b.orderDateTime),
    bezahltAm: bezahlt === null ? null : tagAus(bezahlt),
    geliefertAm: geliefert === null ? null : tagAus(geliefert),
    storniert: b.stateMachineState === "cancelled",
    test: false,
    zahlungsart: { id: letzte?.paymentMethod?.technicalName || zahlungsart, name: zahlungsart },
    zahlungsreferenz: letzte?.captures.find((c) => c.externalReference)?.externalReference ?? "",
    mitGutschein: 0,
    gebuehr: 0,
    email: kunde?.email ?? "",
    ustId: (kunde?.vatIds.find((id) => id.trim()) ?? b.billingAddress?.vatId ?? "").replaceAll(/\s/g, "").toUpperCase(),
    rechnung: rechnung ?? {
      ...{ name: [kunde?.firstName, kunde?.lastName].filter(Boolean).join(" "), firma: kunde?.company ?? "", strasse: "", zusatz: "", plz: "", ort: "" },
      land: "",
    },
    lieferung: anschriftAus(b.deliveries.find((l) => l.shippingOrderAddress)?.shippingOrderAddress),
    ...(ohneBetrag ? { hinweis: ERSTATTUNG_OHNE_BETRAG } : {}),
    ...(problem ? { problem } : {}),
    geaendertAm: geaendertAm(b),
  };
}

const JE_SEITE = 50;
/** So viele Bestellungen fasst ein Zeitraum höchstens; danach merkt sich der Abruf seinen Stand */
const JE_ZEITRAUM = 500;
const JE_VERLAUF = 500;
/** Was gerade erst gespeichert wird, bekommt seine Zeit vor dem Ende der Transaktion: ein paar Sekunden zurück, sonst fehlte es */
const UEBERLAPP_MS = 5_000;

const ERSTATTUNG_FELDER = ["transactions.captures.refunds.createdAt", "transactions.captures.refunds.updatedAt"];
const AENDERUNGEN = ["createdAt", "updatedAt", "transactions.createdAt", "transactions.updatedAt", "deliveries.updatedAt"];

/** Die Datenbank von Shopware vergleicht Zeitpunkte als Text in UTC */
const zeitText = (ms: number): string => new Date(ms).toISOString().replace("T", " ").replace("Z", "");

const anzahl = z.looseObject({ total: z.number() });
const seiteMit = <T extends z.ZodType>(item: T) => z.looseObject({ data: z.array(item) });
const zustandDazu = { stateMachineState: {} };
const mitLand = { associations: { country: {} } };
const RUECKZAHLUNGEN = { captures: { associations: { refunds: { associations: { ...zustandDazu, positions: {} } } } } };

/** Was `POST /api/search/order` mitliefert */
const verknuepft = (mitErstattungen: boolean) => ({
  ...{ ...zustandDazu, currency: {}, orderCustomer: {}, billingAddress: mitLand, lineItems: {} },
  deliveries: { associations: { ...zustandDazu, shippingOrderAddress: mitLand } },
  transactions: { associations: { ...zustandDazu, paymentMethod: {}, ...(mitErstattungen ? RUECKZAHLUNGEN : {}) } },
});

interface Zeitraum {
  von: number;
  /** null: bis jetzt */
  bis: number | null;
}

/** Bestellungen, an denen sich in diesem Zeitraum etwas geändert hat, gleich an welchem Teil */
const geaendertIn = ({ von, bis }: Zeitraum, mitErstattungen: boolean) => [
  {
    type: "multi",
    operator: "or",
    queries: [...AENDERUNGEN, ...(mitErstattungen ? ERSTATTUNG_FELDER : [])].map((field) => ({
      ...{ type: "range", field },
      parameters: { gte: zeitText(von), ...(bis === null ? {} : { lt: zeitText(bis) }) },
    })),
  },
];

type Suchen = ReturnType<typeof shopwareHttp>["suchen"];

/** Zeitpunkte der Wechsel zu diesen Bestellungen; der späteste je Zustand zählt */
async function wechselZu(suchen: Suchen, bestellungen: readonly Bestellung[]): Promise<Wechsel> {
  const teile = bestellungen.flatMap((b) => [b, ...b.transactions, ...b.deliveries, ...erstattungenVon(b)]);
  const zeiten = new Map<string, string>();
  const filter = [
    { type: "equalsAny", field: "referencedId", value: teile.map((e) => e.id) },
    { type: "equalsAny", field: "toStateMachineState.technicalName", value: ["paid", "refunded", "shipped", "completed"] },
  ];
  // let: Seite der Liste
  for (let page = 1; teile.length > 0; page++) {
    if (page > MAX_SEITEN) throw endlos();
    const abfrage = { page, limit: JE_VERLAUF, associations: { toStateMachineState: {} }, filter, sort: [{ field: "createdAt", order: "ASC" }] };
    const { data }: { data: Verlauf[] } = await suchen("state-machine-history", abfrage, seiteMit(verlauf));
    if (data.length > JE_VERLAUF) throw endlos();
    for (const w of data) zeiten.set(`${w.referencedId} ${w.toStateMachineState}`, w.createdAt);
    if (data.length < JE_VERLAUF) break;
  }
  return (id, zustand) => zeiten.get(`${id} ${zustand}`) ?? null;
}

/**
 * Kennungen aller Bestellungen eines Zeitraums, meist mit einer Anfrage: Beim Blättern fiele eine aus, wenn sich eine auf einer früheren Seite
 * inzwischen ändert. Nur wenn sehr viele im selben Augenblick geändert wurden, sind es mehr Seiten; dann noch einmal, bis nichts dazukommt.
 */
async function kennungen(suchen: Suchen, zeitraum: Zeitraum, mitErstattungen: boolean): Promise<string[]> {
  const gefunden = new Set<string>();
  const abfrage = {
    ...{ limit: JE_ZEITRAUM, includes: { order: ["id"] }, filter: geaendertIn(zeitraum, mitErstattungen) },
    sort: [{ field: "id", order: "ASC" }],
  };
  for (;;) {
    const vorher = gefunden.size;
    // let: Seite der Liste
    for (let page = 1; ; page++) {
      const { data } = await suchen("order", { ...abfrage, page }, seiteMit(nurKennung));
      for (const { id } of data) gefunden.add(id);
      if (data.length > JE_ZEITRAUM || page > MAX_SEITEN || gefunden.size > MAX_SEITEN * JE_SEITE) throw endlos();
      if (data.length === JE_ZEITRAUM) continue;
      if (page === 1) return [...gefunden];
      break;
    }
    if (gefunden.size === vorher) return [...gefunden];
  }
}

async function holen(suchen: Suchen, zeitraum: Zeitraum, mitErstattungen: boolean): Promise<ShopBestellung[]> {
  const offen = await kennungen(suchen, zeitraum, mitErstattungen);
  const gelesen: ShopBestellung[] = [];
  while (offen.length > 0) {
    const filter = [{ type: "equalsAny", field: "id", value: offen.splice(0, JE_SEITE) }];
    const { data } = await suchen("order", { limit: JE_SEITE, filter, associations: verknuepft(mitErstattungen) }, seiteMit(bestellung));
    if (data.length > JE_SEITE) throw endlos();
    const wann = await wechselZu(suchen, data);
    gelesen.push(...data.map((b) => bestellungAus(b, wann)));
  }
  return gelesen.toSorted((a, b) => Date.parse(a.geaendertAm) - Date.parse(b.geaendertAm));
}

export function shopwareClient(zugang: ShopwareZugang, optionen: ShopHttpOptions = {}): ShopClient {
  const menge = { bytes: 0 };
  const { suchen, versionPruefen } = shopwareHttp(zugang, { ...optionen, menge });
  const jetzt = optionen.now ?? Date.now;
  const stand = { mitErstattungen: true, angefangen: false };

  /** Ohne die Rechte an Rückzahlungen geht alles andere; ihren Betrag nennt der Shop dann nicht */
  async function mitRechten<T>(tun: () => Promise<T>): Promise<T> {
    return tun().catch((error: unknown) => {
      const fehlend = error instanceof ShopApiError && error.status === 403 ? (error.message.match(/[a-z_]+:read/g) ?? []) : [];
      if (!stand.mitErstattungen || fehlend.length === 0 || !fehlend.every((recht) => recht.startsWith("order_transaction_capture"))) throw error;
      stand.mitErstattungen = false;
      return tun();
    });
  }

  const zaehlen = (zeitraum: Zeitraum) =>
    mitRechten(async () => {
      const filter = geaendertIn(zeitraum, stand.mitErstattungen);
      return (await suchen("order", { limit: 1, "total-count-mode": 1, includes: { order: ["id"] }, filter }, anzahl)).total;
    });

  /** Verkürzt den Zeitraum, bis nicht zu viele Änderungen hineinfallen, höchstens auf eine Millisekunde */
  async function zeitraumAb(von: number, ab: number): Promise<Zeitraum> {
    // let: Ende des Zeitraums
    let bis: number | null = null;
    for (;;) {
      const zahl = await zaehlen({ von: ab, bis });
      if (zahl <= JE_ZEITRAUM) return { von: ab, bis };
      const breite: number = (bis ?? Math.max(jetzt(), von)) - von;
      bis = von + Math.floor(breite * Math.min(0.5, (JE_ZEITRAUM * 0.8) / zahl));
      if (bis <= von) return { von: ab, bis: von + 1 };
    }
  }

  return {
    async pruefen() {
      await versionPruefen();
      const { data } = await mitRechten(() => suchen("order", { limit: 1, associations: verknuepft(stand.mitErstattungen) }, seiteMit(bestellung)));
      await suchen("state-machine-history", { limit: 1, associations: { toStateMachineState: {} } }, seiteMit(verlauf));
      return {
        name: new URL(zugang.adresse).hostname,
        waehrung: data[0]?.currency.isoCode.toUpperCase() ?? "",
        hinweise: stand.mitErstattungen
          ? []
          : [`Der Rolle fehlen die Rechte ${RECHTE_ERSTATTUNG}. Ohne sie nennt Shopware bei einer Teilerstattung den Betrag nicht.`],
      };
    },
    async seite(seit) {
      const von = Date.parse(seit);
      menge.bytes = 0;
      const beginn = jetzt();
      // Mit Überlapp nur am Anfang eines Abrufs: Sonst käme bei vielen Änderungen auf einmal keine Seite voran
      const zeitraum = await zeitraumAb(von, stand.angefangen ? von : von - UEBERLAPP_MS);
      const bestellungen = await holen(suchen, zeitraum, stand.mitErstattungen);
      stand.angefangen = true;
      const letzte = bestellungen.at(-1)?.geaendertAm ?? null;
      // Was sich während des Lesens geändert hat, ist nur zum Teil dabei: Der nächste Abruf beginnt davor
      const bis = letzte !== null && Date.parse(letzte) > beginn ? new Date(beginn).toISOString() : letzte;
      return zeitraum.bis === null ? { bestellungen, bis, weitere: false } : { bestellungen, bis: new Date(zeitraum.bis).toISOString(), weitere: true };
    },
  };
}
