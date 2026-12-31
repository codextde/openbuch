import { z } from "zod";
import { anGesamtbetrag, erstattungTeile, rabatteVerteilen, summeInCent, tagAus } from "./betrag.ts";
import { endlos, MAX_SEITEN, ShopApiError, type ShopHttpOptions } from "./http.ts";
import { type ShopwareZugang, shopwareHttp } from "./shopware-http.ts";
import { type Anschrift, type Bestellung, bestellung, type Preis, type Verlauf, verlauf, type Zahlung, type Zeile } from "./shopware-schema.ts";
import type { ShopAnschrift, ShopBestellung, ShopClient, ShopErstattung, ShopPosition } from "./types.ts";

/*
 * Bestellungen aus Shopware 6 (ab 6.5, selbst betrieben oder Cloud) über die Admin API, nur lesend. Der Zustand einer Zahlung steht nicht
 * an der Bestellung, sondern an ihren Transaktionen, und eine Änderung dort ändert die Bestellung nicht: Der Abruf fragt deshalb nach
 * Änderungen an beiden. Den Tag der Zahlung nennt nur der Verlauf der Zustände (`state-machine-history`).
 */

const BEZAHLT = new Set(["paid", "refunded", "refunded_partially"]);
const VERSCHICKT = new Set(["shipped", "returned", "returned_partially"]);
const ERSTATTUNG_OHNE_BETRAG =
  "Im Shop ist ein Teil der Bestellung erstattet, den Betrag nennt er nicht. Schreib die Korrektur zur Rechnung von Hand und wähle „Erledigt“.";
/** Shopware gibt diese Rechte nicht mit „Rückerstattungen: Ansehen“, sie stehen nur unter „Detaillierte Privilegien“ */
const RECHTE_ERSTATTUNG = "order_transaction_capture:read, order_transaction_capture_refund:read und order_transaction_capture_refund_position:read";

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
  letzter(
    [b, ...b.deliveries, ...b.transactions, ...b.transactions.flatMap((t) => t.captures.flatMap((c) => c.refunds))].flatMap((e) => [e.createdAt, e.updatedAt]),
  )!;

function bezahltAm(b: Bestellung, wann: Wechsel): string | null {
  const bezahlt = b.transactions.filter((t) => BEZAHLT.has(t.stateMachineState));
  return letzter(bezahlt.map((t) => wann(t.id, "paid") ?? (t.stateMachineState === "paid" ? (t.updatedAt ?? t.createdAt) : t.createdAt)));
}

/** Eine Lieferung mit negativen Kosten ist ein Rabatt auf den Versand und wird nie verschickt */
function geliefertAm(b: Bestellung, wann: Wechsel): string | null {
  const lieferungen = b.deliveries.filter((l) => l.stateMachineState !== "cancelled" && summeInCent(l.shippingCosts.totalPrice) >= 0);
  if (lieferungen.length === 0) return b.stateMachineState === "completed" ? (wann(b.id, "completed") ?? b.updatedAt ?? null) : null;
  if (!lieferungen.every((l) => VERSCHICKT.has(l.stateMachineState))) return null;
  return letzter(lieferungen.map((l) => wann(l.id, "shipped") ?? l.updatedAt ?? l.createdAt));
}

function bestellungAus(b: Bestellung, wann: Wechsel): ShopBestellung {
  const bezahlt = bezahltAm(b, wann);
  const oberste = b.lineItems.filter((z) => !z.parentId);
  // Was vor der Zahlung gutgeschrieben wurde, ist ein Rabatt; danach hat der Kunde den ganzen Betrag schon bezahlt
  const gutschriften = oberste.filter((z) => z.type === "credit" && bezahlt !== null && Date.parse(z.createdAt) > Date.parse(bezahlt));
  const ausGutschrift = ausGutschriften(b, gutschriften);
  const brutto = summeInCent(b.amountTotal) + ausGutschrift.reduce((s, e) => s + e.brutto, 0);
  const positionen = positionenAus(
    b,
    oberste.filter((z) => !gutschriften.includes(z)),
    brutto,
  );
  const zahlungen = b.transactions.filter((t) => BEZAHLT.has(t.stateMachineState));
  const zurueck = ausRueckzahlungen(b, zahlungen, positionen, wann);
  const genannt = zurueck.length > 0 ? zurueck : ausGutschrift;
  const erstattet = genannt.reduce((s, e) => s + e.brutto, 0);
  // Neben einer erstatteten Zahlung kann eine zweite gelten, etwa nach einem Wechsel der Zahlungsart
  const ganz = zahlungen.every((t) => t.stateMachineState === "refunded") ? zahlungen.at(-1) : undefined;
  const rest = ganz && erstattet < brutto ? brutto - erstattet : 0;
  // Viele Zahlungserweiterungen setzen nur den Zustand: „erstattet“ heißt dann alles, was noch fehlt
  const restlich: ShopErstattung[] = rest
    ? [
        {
          ...{ id: `rest-${ganz!.id}`, datum: tagAus(wann(ganz!.id, "refunded") ?? ganz!.updatedAt ?? ganz!.createdAt), brutto: rest, grund: "" },
          teile: erstattungTeile(rest, erstattet === 0 ? positionen : [], positionen),
        },
      ]
    : [];
  const ohneBetrag = erstattet === 0 && !ganz && zahlungen.some((t) => t.stateMachineState === "refunded_partially");
  const letzte = (zahlungen.length > 0 ? zahlungen : b.transactions).toSorted((a, z) => Date.parse(a.createdAt) - Date.parse(z.createdAt)).at(-1);
  const geliefert = geliefertAm(b, wann);
  const rechnung = anschriftAus(b.billingAddress);
  const kunde = b.orderCustomer;
  const zahlungsart = letzte?.paymentMethod?.translated?.name || letzte?.paymentMethod?.name || "";
  return {
    id: b.id,
    nummer: b.orderNumber || b.id,
    waehrung: b.currency.isoCode.toUpperCase(),
    brutto,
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
    positionen,
    erstattungen: [...genannt, ...restlich],
    ...(ohneBetrag ? { hinweis: ERSTATTUNG_OHNE_BETRAG } : {}),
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

type Suchen = ReturnType<typeof shopwareHttp>;

/** Zeitpunkte der Wechsel zu diesen Bestellungen; der späteste je Zustand zählt */
async function wechselZu(suchen: Suchen, bestellungen: readonly Bestellung[]): Promise<Wechsel> {
  const teile = bestellungen.flatMap((b) => [b, ...b.transactions, ...b.deliveries, ...b.transactions.flatMap((t) => t.captures.flatMap((c) => c.refunds))]);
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
    for (const w of data) zeiten.set(`${w.referencedId} ${w.toStateMachineState}`, w.createdAt);
    if (data.length < JE_VERLAUF) break;
  }
  return (id, zustand) => zeiten.get(`${id} ${zustand}`) ?? null;
}

async function holen(suchen: Suchen, zeitraum: Zeitraum, mitErstattungen: boolean): Promise<ShopBestellung[]> {
  const gelesen = new Map<string, ShopBestellung>();
  const abfrage = {
    ...{ limit: JE_SEITE, filter: geaendertIn(zeitraum, mitErstattungen), associations: verknuepft(mitErstattungen) },
    sort: [{ field: "id", order: "ASC" }],
  };
  // let: Seite der Liste
  for (let page = 1; page <= MAX_SEITEN; page++) {
    const { data } = await suchen("order", { ...abfrage, page }, seiteMit(bestellung));
    const wann = await wechselZu(suchen, data);
    for (const b of data) gelesen.set(b.id, bestellungAus(b, wann));
    if (data.length < JE_SEITE) return [...gelesen.values()].toSorted((a, b) => Date.parse(a.geaendertAm) - Date.parse(b.geaendertAm));
  }
  throw endlos();
}

export function shopwareClient(zugang: ShopwareZugang, optionen: ShopHttpOptions = {}): ShopClient {
  const suchen = shopwareHttp(zugang, optionen);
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
      // Mit Überlapp nur am Anfang eines Abrufs: Sonst käme bei vielen Änderungen auf einmal keine Seite voran
      const zeitraum = await zeitraumAb(von, stand.angefangen ? von : von - UEBERLAPP_MS);
      const bestellungen = await holen(suchen, zeitraum, stand.mitErstattungen);
      stand.angefangen = true;
      return zeitraum.bis === null
        ? { bestellungen, bis: bestellungen.at(-1)?.geaendertAm ?? null, weitere: false }
        : { bestellungen, bis: new Date(zeitraum.bis).toISOString(), weitere: true };
    },
  };
}
