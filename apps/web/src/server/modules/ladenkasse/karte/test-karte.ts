import { z } from "zod";

/*
 * SumUp und Stripe für Tests, nachgebaut nach ihren veröffentlichten Beschreibungen. Ein Gerät je Anbieter; was der Kunde tut,
 * stellt der Test ein. `abgebucht` zählt jede Belastung einer Karte: Mehr als eine je Verkauf darf es nie geben.
 */

export const SUMUP_TESTZUGANG = { anbieter: "sumup", schluessel: "sup_sk_testkasse1", haendler: "MH4H92C7" } as const;
export const stripeTestzugang = (echt = true) => ({ anbieter: "stripe", schluessel: echt ? "rk_live_testkasse1" : "rk_test_testkasse1" }) as const;
export const SUMUP_GERAET = "rdr_TEST1";
export const STRIPE_GERAET = "tmr_TEST1";
export const KOPPLUNGSCODE = "4WLFDSBF";

interface Auftrag {
  id: string;
  betrag: number;
  stand: "wartet" | "bezahlt" | "gescheitert";
  /** Am Gerät angekommen */
  amGeraet: boolean;
}

export interface TestKarten {
  /** Was der Kunde am Gerät tut, sobald der Betrag dort steht */
  kunde: "wartet" | "zahlt" | "abgelehnt";
  /** `verloren`: Der Auftrag kommt an, die Antwort nicht. `weg`: Der Anbieter ist nicht erreichbar */
  netz: "ok" | "verloren" | "weg";
  geraet: "bereit" | "aus";
  umgebung: "test" | "echt";
  /** Cent, die der Anbieter zu viel abbucht */
  zuviel: number;
  abgebucht: number[];
  anfragen: string[];
  /** Der Kunde hält seine Karte jetzt ans Gerät */
  zahle(): void;
  fetch(url: URL, init: RequestInit): Promise<Response>;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stripeFehler = (code: string, message: string, status = 400) => json({ error: { type: "invalid_request_error", code, message } }, status);

export function testKarten(umgebung: "test" | "echt" = "echt"): TestKarten {
  const auftraege: Auftrag[] = [];
  const geraete = [{ id: SUMUP_GERAET, name: "Solo Tresen", status: "paired", device: { identifier: "200600000001", model: "solo" } }];
  const nachSchluessel = new Map<string, string>();
  const t: TestKarten = {
    kunde: "wartet",
    netz: "ok",
    geraet: "bereit",
    umgebung,
    zuviel: 0,
    abgebucht: [],
    anfragen: [],
    zahle() {
      const a = auftraege.at(-1);
      if (!a?.amGeraet || a.stand !== "wartet") throw new Error("Am Gerät steht kein Betrag");
      a.stand = "bezahlt";
      t.abgebucht.push(a.betrag + t.zuviel);
    },
    async fetch(url, init) {
      const method = init.method ?? "GET";
      t.anfragen.push(`${method} ${url.pathname}`);
      if (t.netz === "weg") throw new TypeError("fetch failed");
      const antwort = url.hostname === "api.sumup.com" ? sumup(method, url, init) : stripe(method, url, init);
      if (t.netz === "verloren" && /checkout$|process_payment_intent$/.test(url.pathname)) throw new TypeError("fetch failed");
      return antwort;
    },
  };
  const ansGeraet = (a: Auftrag) => {
    a.amGeraet = true;
    if (t.kunde === "zahlt") t.zahle();
    if (t.kunde === "abgelehnt") a.stand = "gescheitert";
  };
  const laeuft = () => auftraege.find((a) => a.amGeraet && a.stand === "wartet");

  function sumup(method: string, url: URL, init: RequestInit): Response {
    if (new Headers(init.headers).get("authorization") !== `Bearer ${SUMUP_TESTZUGANG.schluessel}`) return json({ title: "Unauthorized" }, 401);
    const pfad = url.pathname.replace(`/merchants/${SUMUP_TESTZUGANG.haendler}`, "");
    const body: unknown = init.body ? JSON.parse(init.body as string) : null;
    if (pfad === "/v1") return json({ merchant_code: SUMUP_TESTZUGANG.haendler, default_currency: "EUR", sandbox: t.umgebung === "test" });
    if (pfad === "/v0.1/readers" && method === "GET") return json({ items: geraete });
    if (pfad === "/v0.1/readers") {
      const { pairing_code, name } = z.object({ pairing_code: z.string().min(8).max(9), name: z.string().min(1) }).parse(body);
      if (pairing_code !== KOPPLUNGSCODE) return json({ detail: "There's no pending reader for the submitted pairing code." }, 404);
      const neu = { id: "rdr_TEST2", name, status: "processing", device: { identifier: "200600000002", model: "solo" } };
      geraete.push(neu);
      return json(neu, 201);
    }
    if (pfad === `/v0.1/readers/${SUMUP_GERAET}/checkout`) {
      const { total_amount } = z
        .object({ total_amount: z.object({ currency: z.literal("EUR"), minor_unit: z.literal(2), value: z.number().int().min(1) }) })
        .parse(body);
      if (t.geraet === "aus" || laeuft())
        return json({ errors: { type: t.geraet === "aus" ? "READER_OFFLINE" : "READER_BUSY", detail: "The reader cannot start a checkout." } }, 422);
      const a: Auftrag = { id: crypto.randomUUID(), betrag: total_amount.value, stand: "wartet", amGeraet: false };
      auftraege.push(a);
      ansGeraet(a);
      return json({ data: { client_transaction_id: a.id, checkout_id: `co_${a.id}` } }, 201);
    }
    if (pfad === `/v0.1/readers/${SUMUP_GERAET}/terminate`) {
      const a = laeuft();
      if (a) a.stand = "gescheitert";
      return new Response(null, { status: 202 });
    }
    const a = auftraege.find((x) => url.searchParams.get("client_transaction_id") === x.id || pfad.endsWith(`/checkout/co_${x.id}`));
    if (!a) return json({ error_code: "NOT_FOUND", message: "Resource not found" }, 404);
    if (pfad === "/v2.1/transactions") {
      const status = { wartet: "PENDING", bezahlt: "SUCCESSFUL", gescheitert: "FAILED" }[a.stand];
      return json({ id: a.id, status, amount: (a.betrag + t.zuviel) / 100, currency: "EUR" });
    }
    return json({ data: { status: { wartet: "pending", bezahlt: "successful", gescheitert: "failed" }[a.stand] } });
  }

  function stripe(method: string, url: URL, init: RequestInit): Response {
    const kopf = new Headers(init.headers);
    if (kopf.get("authorization") !== `Bearer ${stripeTestzugang(t.umgebung === "echt").schluessel}`) return stripeFehler("", "Invalid API Key provided", 401);
    if (!kopf.get("stripe-version")) return stripeFehler("", "Version fehlt");
    const felder = new URLSearchParams((init.body as string | undefined) ?? "");
    const pi = (a: Auftrag) => ({
      id: a.id,
      object: "payment_intent",
      status: { wartet: "requires_payment_method", bezahlt: "succeeded", gescheitert: abgeschlossen.has(a.id) ? "canceled" : "requires_payment_method" }[
        a.stand
      ],
      amount_received: a.stand === "bezahlt" ? a.betrag + t.zuviel : 0,
      currency: "eur",
    });
    const geraet = () => {
      const a = auftraege.findLast((x) => x.amGeraet);
      const status = a ? { wartet: "in_progress", bezahlt: "succeeded", gescheitert: "failed" }[a.stand] : "";
      const action = a && {
        type: "process_payment_intent",
        status,
        failure_code: a.stand === "gescheitert" ? "card_declined" : null,
        process_payment_intent: { payment_intent: a.id },
      };
      return {
        id: STRIPE_GERAET,
        object: "terminal.reader",
        label: "S700 Tresen",
        device_type: "stripe_s700",
        livemode: t.umgebung === "echt",
        status: t.geraet === "aus" ? "offline" : "online",
        action: action ?? null,
      };
    };
    if (url.pathname === "/v1/terminal/readers") return json({ object: "list", data: [geraet()], has_more: false });
    if (url.pathname === `/v1/terminal/readers/${STRIPE_GERAET}`) return json(geraet());
    if (url.pathname === "/v1/payment_intents" && method === "POST") {
      if (felder.get("allowed_payment_method_types[]") !== "card_present" || felder.get("currency") !== "eur")
        return stripeFehler("parameter_invalid", "card_present fehlt");
      const schluessel = kopf.get("idempotency-key")!;
      const bekannt = auftraege.find((x) => x.id === nachSchluessel.get(schluessel));
      if (bekannt) return json(pi(bekannt));
      const a: Auftrag = { id: `pi_${auftraege.length + 1}`, betrag: Number(felder.get("amount")), stand: "wartet", amGeraet: false };
      auftraege.push(a);
      nachSchluessel.set(schluessel, a.id);
      return json(pi(a));
    }
    if (url.pathname === `/v1/terminal/readers/${STRIPE_GERAET}/process_payment_intent`) {
      if (t.geraet === "aus") return stripeFehler("terminal_reader_offline", "Reader is currently offline.");
      ansGeraet(auftraege.find((x) => x.id === felder.get("payment_intent"))!);
      return json(geraet());
    }
    if (url.pathname === `/v1/terminal/readers/${STRIPE_GERAET}/cancel_action`) {
      const a = laeuft();
      if (a) a.stand = "gescheitert";
      return json(geraet());
    }
    const a = auftraege.find((x) => url.pathname.startsWith(`/v1/payment_intents/${x.id}`));
    if (!a) return stripeFehler("resource_missing", "No such payment_intent", 404);
    if (url.pathname.endsWith("/cancel")) {
      if (a.stand === "bezahlt") return stripeFehler("payment_intent_unexpected_state", "This PaymentIntent has a status of succeeded.");
      a.stand = "gescheitert";
      abgeschlossen.add(a.id);
    }
    return json(pi(a));
  }
  /** Bei Stripe stornierte Zahlungen */
  const abgeschlossen = new Set<string>();
  return t;
}

/** Leitet die Anfragen an SumUp und Stripe auf den Nachbau um; gibt die Funktion zurück, die das rückgängig macht */
export function fangeKartenAb(karten: TestKarten): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    return ["api.sumup.com", "api.stripe.com"].includes(url.hostname) ? karten.fetch(url, init) : original(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}
