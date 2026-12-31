import { type Testbestellung, type Testerstattung, type Testposition, type Testshop, TESTSCHLUESSEL } from "./testshop.ts";

/* Nachgebaute REST-API von ePages: Liste mit Seiten und Zeitfiltern, einzelne Bestellung, Belege */

const gesamt = (b: Testbestellung): number => b.brutto ?? b.positionen.reduce((s, p) => s + p.brutto, 0);
const netto = (p: Pick<Testposition, "brutto" | "satz">): number => Math.round(p.brutto / (1 + p.satz / 100));
const zeit = (iso: string | undefined): string | null => (iso ? new Date(iso).toISOString() : null);
const preis = (cent: number, taxType = "GROSS") => ({ taxType, formatted: `${(cent / 100).toFixed(2)} €`, amount: cent / 100, currency: "EUR" });
const steuerklasse = (percentage: number) => ({ taxClassId: `steuer-${percentage}`, name: "standard", percentage });

const kopf = (b: Testbestellung) => ({
  ...{ orderId: String(b.id), orderNumber: b.nummer ?? String(b.id), creationDate: zeit(b.bestellt), lastUpdatedOnDate: zeit(b.geaendert) },
  ...{ paidOn: zeit(b.bezahlt), dispatchedOn: zeit(b.verschickt), rejectedOn: b.storniert ? zeit(b.geaendert) : null, returnedOn: zeit(b.zurueck) },
  ...{ deliveredOn: null, viewedOn: null, currencyId: b.waehrung ?? "EUR", taxModel: b.steuerart === "net" ? "NET" : "GROSS" },
  grandTotal: (gesamt(b) / 100).toFixed(2),
  // Die Steuerklasse bleibt stehen, auch wenn der Shop keine Steuer berechnet
  totalTax: b.steuerart === "tax-free" ? "0" : (b.positionen.reduce((s, p) => s + p.brutto - netto(p), 0) / 100).toFixed(2),
});

function behaelter(b: Testbestellung, positionen: { p: Testposition; i: number }[], brutto: number) {
  const inNetto = b.steuerart === "net";
  const ohneSteuer = b.nettopreise ? "NET" : "GROSS";
  const versand = positionen.filter(({ p }) => p.art === "versand").reduce((s, { p }) => s + (inNetto ? netto(p) : p.brutto), 0);
  return {
    grandTotal: preis(brutto),
    productLineItems: positionen
      .filter(({ p }) => p.art !== "versand" && !p.typ)
      .map(({ p, i }) => ({
        ...{ lineItemId: String(b.id * 100 + i), productId: `produkt-${i}`, sku: `ART-${b.id * 100 + i}`, name: p.name, variationString: null },
        ...{ quantity: { amount: p.menge ?? 1, unit: "Stück" }, lineItemPrice: inNetto ? preis(netto(p), "NET") : preis(p.brutto, ohneSteuer) },
        ...{ lineItemCouponDiscount: null, taxClass: steuerklasse(p.satz) },
      })),
    shippingPrice: preis(versand, inNetto ? "NET" : ohneSteuer),
    couponLineItem: b.gutschein ? { couponCode: "WINTER", name: "Gutschein", lineItemPrice: preis(b.gutschein) } : null,
    ...{ deposits: [], ecoParticipations: [], shippingOptions: [], basketDiscount: { links: [] } },
  };
}

function epagesBestellung(b: Testbestellung) {
  const k = b.kunde ?? {};
  const alle = b.positionen.map((p, i) => ({ p, i }));
  const versand = b.positionen.find((p) => p.art === "versand");
  const inhalt = behaelter(b, alle, gesamt(b));
  return {
    ...kopf(b),
    billingAddress: {
      ...{ company: k.firma ?? null, firstName: k.vorname ?? "Erika", lastName: k.nachname ?? "Muster", street: k.strasse ?? "Musterweg 1" },
      ...{ streetDetails: null, addressExtension: null, zipCode: k.plz ?? "10115", city: k.ort ?? "Berlin", country: k.land ?? "DE" },
      ...{ vatId: k.ustId ?? null, emailAddress: k.email ?? "erika@example.com" },
    },
    shippingAddress: null,
    shippingData: {
      shippingMethod: { id: "v", name: versand?.name ?? "Standard" },
      price: inhalt.shippingPrice,
      taxes: versand ? [{ taxClass: steuerklasse(versand.satz), price: preis(versand.brutto - netto(versand), "NONE") }] : [],
    },
    paymentData: {
      paymentMethod: { id: "z", name: "Kreditkarte", providerName: b.zahlungsart ?? null, additionalData: null },
      ...{ transactionId: b.zahlungsreferenz ?? null, price: preis(0), status: null, taxes: null },
    },
    lineItemContainer: inhalt,
  };
}

const gutschrift = (b: Testbestellung, e: Testerstattung) => ({
  ...{ orderId: String(b.id), documentType: "CreditNote", documentNumber: String(e.id), issueDate: zeit(e.am), creationDate: zeit(e.am) },
  lineItemContainer: behaelter(
    { ...b, gutschein: undefined },
    (e.positionen ?? []).map((i) => ({ p: b.positionen[i]!, i })),
    e.brutto,
  ),
});

export function epagesAntwort(shop: Testshop, url: URL, header: Headers): Response {
  // Laut Beschreibung sind Fehler auch einmal HTML
  if (header.get("authorization") !== `Bearer ${TESTSCHLUESSEL.epages}`) return new Response("<h2>HTTP ERROR: 403</h2>", { status: 403 });
  if (header.get("accept") !== "application/vnd.epages.v1+json") return new Response("", { status: 406 });
  if (!url.pathname.startsWith("/rs/shops/Kaffeeladen/")) return Response.json({ message: "Shop not found", status: "404" }, { status: 404 });
  const [, id, belege] = /\/orders\/([^/]+)(\/documents)?$/.exec(url.pathname) ?? [];
  const seite = (items: unknown[]) => {
    const [page, je] = [Number(url.searchParams.get("page") ?? 1), Number(url.searchParams.get("resultsPerPage") ?? 10)];
    return Response.json({ results: items.length, page, resultsPerPage: je, items: items.slice((page - 1) * je, page * je) });
  };
  if (id) {
    const b = shop.bestellungen.find((x) => String(x.id) === id)!;
    return belege ? seite((b.erstattungen ?? []).map((e) => gutschrift(b, e))) : Response.json(epagesBestellung(b));
  }
  const grenze = (name: string) => (url.searchParams.has(name) ? Date.parse(url.searchParams.get(name)!) : null);
  const [von, bis, geaendert] = [grenze("createdAfter"), grenze("createdBefore"), grenze("updatedFrom")];
  const passend = shop.bestellungen.filter(
    (b) =>
      (von === null || Date.parse(b.bestellt) > von) &&
      (bis === null || Date.parse(b.bestellt) < bis) &&
      (geaendert === null || Date.parse(b.geaendert) >= geaendert),
  );
  return seite(passend.toSorted((a, b) => Date.parse(b.bestellt) - Date.parse(a.bestellt)).map(kopf));
}
