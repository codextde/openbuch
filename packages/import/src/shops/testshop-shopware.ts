import { type Testbestellung, type Testposition, type Testshop, TESTSCHLUESSEL } from "./testshop.ts";

/* Nachgebaute Admin API von Shopware 6: Token, Suche nach Bestellungen mit Zeitfiltern und Seiten, Verlauf der Zustände */

const zahl = (cent: number): number => cent / 100;
const zeit = (iso: string): string => new Date(iso).toISOString().replace("Z", "+00:00");
const gesamt = (b: Testbestellung): number => b.brutto ?? b.positionen.reduce((s, p) => s + p.brutto, 0);
const steuer = (brutto: number, satz: number): number => brutto - brutto / (1 + satz / 100);

/** Mit `netto` stehen Preise und Teile ohne Steuer da, die Steuer daneben */
const preis = (teile: { brutto: number; satz: number }[], netto = false) => {
  const wert = ({ brutto, satz }: { brutto: number; satz: number }) => (netto ? brutto - steuer(brutto, satz) : brutto);
  const summe = teile.reduce((s, t) => s + wert(t), 0);
  return {
    ...{ unitPrice: zahl(summe), totalPrice: zahl(summe), quantity: 1, taxRules: [], apiAlias: "calculated_price" },
    calculatedTaxes: teile.map((t) => ({ tax: zahl(steuer(t.brutto, t.satz)), taxRate: t.satz, price: zahl(wert(t)), apiAlias: "cart_tax_calculated" })),
  };
};

const zustand = (technicalName: string) => ({ technicalName, apiAlias: "state_machine_state" });

function zahlungsstand(b: Testbestellung): string {
  if (!b.bezahlt) return "open";
  if (b.zustand) return b.zustand;
  const erstattet = (b.erstattungen ?? []).reduce((s, e) => s + e.brutto, 0);
  return erstattet === 0 ? "paid" : erstattet >= gesamt(b) ? "refunded" : "refunded_partially";
}

const kennung = (b: Testbestellung, i: number) => `${b.id * 100 + i}`;

function zeile(b: Testbestellung, p: Testposition, i: number) {
  const teile = p.teile ?? [{ brutto: p.brutto, satz: p.satz }];
  return {
    ...{ id: kennung(b, i), type: p.typ ?? "product", label: p.name, quantity: p.menge ?? 1, parentId: null, apiAlias: "order_line_item" },
    ...{ createdAt: zeit(p.am ?? b.bestellt), updatedAt: null, price: preis(teile, b.steuerart === "net") },
    payload: p.typ ? [] : { productNumber: `ART-${kennung(b, i)}` },
    states: p.versand === undefined ? [] : [p.versand ? "is-physical" : "is-download"],
  };
}

export function shopwareBestellung(b: Testbestellung) {
  const k = b.kunde ?? {};
  const name = { firstName: k.vorname ?? "Erika", lastName: k.nachname ?? "Muster", company: k.firma ?? null };
  const anschrift = {
    ...{ ...name, department: null, street: k.strasse ?? "Musterweg 1", zipcode: k.plz ?? "10115", city: k.ort ?? "Berlin", vatId: null },
    ...{ additionalAddressLine1: null, additionalAddressLine2: null, country: { iso: k.land ?? "DE" }, apiAlias: "order_address" },
  };
  const angelegt = { createdAt: zeit(b.bestellt), updatedAt: null };
  const waren = b.positionen.map((p, i) => ({ p, i })).filter(({ p }) => p.art !== "versand");
  const porto = b.positionen.filter((p) => p.art === "versand").map((p) => ({ brutto: p.brutto, satz: p.satz }));
  const netto = b.steuerart === "net";
  const erstattet = b.zustand
    ? []
    : (b.erstattungen ?? []).map((e) => ({
        ...{ id: String(e.id), createdAt: zeit(e.am), updatedAt: null, reason: e.grund ?? null },
        stateMachineState: zustand(e.laeuft ? "in_progress" : "completed"),
        amount: { ...preis([]), totalPrice: zahl(e.brutto) },
        positions: (e.positionen ?? []).map((i) => ({
          ...{ orderLineItemId: b.positionen[i]!.art === "versand" ? "versand" : kennung(b, i), quantity: 1, reason: null },
          amount: preis([b.positionen[i]!]),
        })),
      }));
  const gezahlt = zahlungsstand(b);
  return {
    ...{ id: String(b.id), orderNumber: b.nummer ?? String(b.id), orderDateTime: zeit(b.bestellt), apiAlias: "order" },
    ...{ createdAt: zeit(b.bestellt), updatedAt: zeit(b.geaendert), taxStatus: b.steuerart ?? "gross", amountTotal: zahl(gesamt(b)) },
    ...{ shippingCosts: preis(porto, netto), currency: { isoCode: b.waehrung ?? "EUR" }, billingAddress: anschrift },
    stateMachineState: zustand(b.storniert ? "cancelled" : b.verschickt ? "completed" : "open"),
    orderCustomer: { ...name, email: k.email ?? "erika@example.com", vatIds: k.ustId ? [k.ustId] : null },
    lineItems: waren.map(({ p, i }) => zeile(b, p, i)),
    deliveries: [
      {
        ...angelegt,
        id: `l-${b.id}`,
        stateMachineState: zustand(b.verschickt ? "shipped" : "open"),
        shippingCosts: preis(porto),
        shippingOrderAddress: anschrift,
      },
    ],
    transactions: [
      {
        ...{ ...angelegt, id: `t-${b.id}`, amount: preis([{ brutto: gesamt(b), satz: 19 }]), stateMachineState: zustand(gezahlt) },
        paymentMethod: { name: "Kreditkarte", technicalName: b.zahlungsart ?? "payment_karte", translated: { name: "Kreditkarte" } },
        captures: erstattet.length > 0 ? [{ externalReference: b.zahlungsreferenz ?? null, refunds: erstattet }] : [],
      },
    ],
  };
}

/** Wechsel des Zustands, aus denen OpenBuch die Tage liest */
const verlauf = (b: Testbestellung) => [
  ...(b.bezahlt ? [{ referencedId: `t-${b.id}`, createdAt: zeit(b.bezahlt), toStateMachineState: zustand(b.angezahlt ? "paid_partially" : "paid") }] : []),
  ...(b.verschickt ? [{ referencedId: `l-${b.id}`, createdAt: zeit(b.verschickt), toStateMachineState: zustand("shipped") }] : []),
  ...(b.erstattungen ?? [])
    .filter((e) => !e.laeuft)
    .map((e) =>
      b.zustand
        ? { referencedId: `t-${b.id}`, createdAt: zeit(e.am), toStateMachineState: zustand(b.zustand) }
        : { referencedId: String(e.id), createdAt: zeit(e.am), toStateMachineState: zustand("completed") },
    ),
];

/** Alle Werte unter einem Pfad wie „transactions.captures.refunds.createdAt“ */
function werte(daten: unknown, pfad: string[]): unknown[] {
  if (Array.isArray(daten)) return daten.flatMap((d) => werte(d, pfad));
  const [feld, ...rest] = pfad;
  return feld === undefined ? [daten] : typeof daten === "object" && daten !== null ? werte((daten as Record<string, unknown>)[feld], rest) : [];
}

interface Filter {
  type: string;
  field: string;
  value: string[];
  queries: Filter[];
  parameters: { gte?: string; lt?: string };
}

function passt(daten: unknown, f: Filter): boolean {
  if (f.type === "multi") return f.queries.some((q) => passt(daten, q));
  const da = werte(daten, f.field.split("."));
  if (f.type === "equalsAny") return da.some((wert) => f.value.includes(String(wert)));
  const ms = (text: string) => Date.parse(`${text.replace(" ", "T")}Z`);
  return da.some(
    (wert) =>
      typeof wert === "string" && Date.parse(wert) >= ms(f.parameters.gte!) && (f.parameters.lt === undefined || Date.parse(wert) < ms(f.parameters.lt)),
  );
}

interface Kriterien {
  page?: number;
  limit?: number;
  filter?: Filter[];
  associations?: { transactions?: { associations?: { captures?: unknown } } };
  "total-count-mode"?: number;
}

const fehler = (status: number, title: string, detail: string) => Response.json({ errors: [{ status: String(status), code: "0", title, detail }] }, { status });

export function shopwareAntwort(shop: Testshop, url: URL, kopf: Headers, text: string): Response {
  const body = JSON.parse(text || "{}") as Kriterien & { client_id?: string; client_secret?: string };
  if (url.pathname.endsWith("/api/oauth/token")) {
    const richtig = body.client_id === TESTSCHLUESSEL.zugangsId && body.client_secret === TESTSCHLUESSEL.schluesselSicher;
    if (!richtig) return fehler(401, "The user credentials were incorrect.", "Client authentication failed");
    shop.anmeldungen = (shop.anmeldungen ?? 0) + 1;
    return Response.json({ token_type: "Bearer", expires_in: 600, access_token: `token-${shop.anmeldungen}` });
  }
  if (kopf.get("authorization") !== `Bearer token-${shop.anmeldungen}`)
    return fehler(401, "The resource owner or authorization server denied the request.", "Access token could not be verified");
  if (url.pathname.endsWith("/api/_info/version")) return Response.json({ version: shop.version ?? "6.7.2.0" });
  const mitErstattungen = JSON.stringify(body).includes("captures");
  const fehlt = (shop.fehlendeRechte ?? []).filter((recht) => mitErstattungen || !recht.startsWith("order_transaction_capture"));
  if (fehlt.length > 0) return fehler(403, "Forbidden", JSON.stringify({ message: "Missing privilege", missingPrivileges: fehlt }));
  const alle = url.pathname.endsWith("/state-machine-history") ? shop.bestellungen.flatMap(verlauf) : shop.bestellungen.map(shopwareBestellung);
  const passend = alle.filter((e) => (body.filter ?? []).every((f) => passt(e, f)));
  const limit = body.limit ?? 25;
  const data = passend.slice(((body.page ?? 1) - 1) * limit, (body.page ?? 1) * limit);
  // Ohne Verknüpfung in der Abfrage kommen auch keine Erstattungen
  const ohne = !body.associations?.transactions?.associations?.captures;
  const gekuerzt = ohne ? data.map((e) => ("transactions" in e ? { ...e, transactions: e.transactions.map((t) => ({ ...t, captures: null })) } : e)) : data;
  return Response.json({ total: body["total-count-mode"] === 1 ? passend.length : data.length, data: gekuerzt, aggregations: [] });
}
