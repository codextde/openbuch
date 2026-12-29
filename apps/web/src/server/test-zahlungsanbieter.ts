import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/*
 * Nachgebaute Schnittstellen von Stripe, Mollie und PayPal für Tests der Online-Zahlung, mit einer Seite zum Bezahlen. Sie hält
 * sich an das, was die Doku der Anbieter zu den benutzten Aufrufen sagt: Zugang im Kopf, gleiche Kennung ergibt dieselbe Zahlung,
 * Fehler in der Form des Anbieters. Die Umsätze von Stripe stehen danach auch in der Liste, die der Abruf liest.
 */

type Zustand = "offen" | "zugestimmt" | "unterwegs" | "bezahlt" | "gescheitert" | "zu";

export interface FalscheZahlung {
  id: string;
  anbieter: "stripe" | "mollie" | "paypal";
  zustand: Zustand;
  cent: number;
  beschreibung: string;
  zurueck: string;
  angaben: Record<string, string>;
  /** Kennung des Umsatzes; leer, solange der Anbieter ihn noch nicht nennt */
  umsatz: string;
  art: string;
  erstellt: number;
  /** Zurück an den Kunden, in Cent */
  erstattet: number;
  /** Der Kunde hat der Zahlung bei seiner Bank widersprochen */
  widersprochen: boolean;
}

export const STRIPE_KEY = ["rk", "live", "e2eBeispielSchluessel4711"].join("_");
export const STRIPE_SECRET = ["whsec", "e2eBeispielGeheimnis4711"].join("_");
export const MOLLIE_KEY = ["live", "e2eBeispielSchluesselMollie4711"].join("_");
export const PAYPAL_ZUGANG = { clientId: "e2eBeispielClientId4711", clientSecret: "e2eBeispielSecret4711", webhookId: "WH-E2E4711" };

const sekunden = () => Math.floor(Date.now() / 1000);
const euro = (cent: number) => (cent / 100).toFixed(2);
const gebuehr = (cent: number) => Math.round(cent * 0.015) + 25;

export class FalscheAnbieter {
  readonly zahlungen = new Map<string, FalscheZahlung>();
  /** Jede Anfrage mit Methode und Pfad, für Fragen wie „nur einmal angelegt?“ */
  readonly anfragen: string[] = [];
  /** Kennung gegen doppeltes Anlegen → Zahlung */
  private readonly einmalig = new Map<string, string>();
  /** Pfade, die der Zugang nicht lesen darf */
  readonly verboten = new Set<string>();
  /** Antwortet auf alles mit diesem Status, wenn gesetzt */
  stoerung: number | null = null;
  private server: Server | null = null;
  url = "";

  async start(port = 0): Promise<this> {
    this.server = createServer((request, response) => {
      this.antworten(request, response).catch((error: unknown) => {
        response.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>((bereit) => this.server!.listen(port, "127.0.0.1", bereit));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((fertig) => (this.server ? this.server.close(fertig) : fertig(undefined)));
  }

  /** Was der Kunde auf der Seite des Anbieters tut */
  setze(id: string, zustand: Zustand, art = "card"): void {
    const zahlung = this.zahlungen.get(id);
    if (!zahlung) throw new Error(`Zahlung ${id} gibt es nicht`);
    // Der Anbieter nennt ganze Sekunden; aufgerundet liegt die Zahlung nie vor der Seite, auf der sie begann
    Object.assign(zahlung, { zustand, art, erstellt: Math.ceil(Date.now() / 1000) });
  }

  /** Was der Verkäufer oder die Bank des Kunden danach auslöst */
  erstatte(id: string, cent: number, widersprochen = false): void {
    Object.assign(this.zahlungen.get(id)!, { erstattet: cent, widersprochen });
  }

  letzte(): FalscheZahlung {
    const zahlung = [...this.zahlungen.values()].at(-1);
    if (!zahlung) throw new Error("Es gibt keine Zahlung");
    return zahlung;
  }

  private neu(
    anbieter: FalscheZahlung["anbieter"],
    id: string,
    schluessel: string,
    werte: Pick<FalscheZahlung, "cent" | "beschreibung" | "zurueck" | "angaben">,
  ) {
    const schon = this.einmalig.get(schluessel);
    if (schon) return this.zahlungen.get(schon)!;
    const zahlung: FalscheZahlung = {
      id,
      anbieter,
      zustand: "offen",
      umsatz: `txn_${randomUUID().slice(0, 8)}`,
      art: "",
      erstellt: sekunden(),
      erstattet: 0,
      widersprochen: false,
      ...werte,
    };
    this.zahlungen.set(id, zahlung);
    this.einmalig.set(schluessel, id);
    return zahlung;
  }

  private async antworten(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.url);
    const teile: Buffer[] = [];
    for await (const teil of request) teile.push(teil as Buffer);
    const body = Buffer.concat(teile).toString("utf8");
    this.anfragen.push(`${request.method} ${url.pathname}`);
    const json = (status: number, wert: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(wert));
    if (url.pathname.startsWith("/bezahlen/")) return this.seite(url, response);
    if (this.stoerung) return void json(this.stoerung, { error: { message: "Störung" }, detail: "Störung", message: "Störung" });
    const [status, wert] =
      url.pathname.startsWith("/v2/payments") || url.pathname.startsWith("/v2/profiles") || url.pathname.startsWith("/v2/methods")
        ? this.mollie(request, url, body)
        : url.pathname.startsWith("/v2/checkout") || /^\/v1\/(oauth2|reporting|notifications)/.test(url.pathname)
          ? this.paypal(request, url, body)
          : this.stripe(request, url, body);
    json(status, wert);
  }

  /** Seite zum Bezahlen: je Knopf ein Ausgang, danach zurück zum Verkäufer */
  private seite(url: URL, response: ServerResponse): void {
    const id = url.pathname.split("/")[2]!;
    const zahlung = this.zahlungen.get(id);
    if (!zahlung) return void response.writeHead(404).end("unbekannt");
    const ausgang = url.searchParams.get("ausgang");
    if (ausgang) {
      if (ausgang === "bezahlt") this.setze(id, zahlung.anbieter === "paypal" ? "zugestimmt" : "bezahlt");
      if (ausgang === "lastschrift") this.setze(id, "unterwegs", "sepa_debit");
      return void response.writeHead(303, { location: zahlung.zurueck }).end();
    }
    const knopf = (wert: string, text: string) => `<p><a href="?ausgang=${wert}">${text}</a></p>`;
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(
        `<!doctype html><html lang="de"><title>Bezahlen</title><h1>${zahlung.beschreibung}</h1><p>${euro(zahlung.cent)} EUR</p>${knopf("bezahlt", "Bezahlen")}${knopf("lastschrift", "Mit Lastschrift bezahlen")}${knopf("abbruch", "Abbrechen")}`,
      );
  }

  // Stripe

  private stripe(request: IncomingMessage, url: URL, body: string): [number, unknown] {
    const fehler = (status: number, message: string): [number, unknown] => [status, { error: { message, type: "invalid_request_error" } }];
    if (request.headers.authorization !== `Bearer ${STRIPE_KEY}`) return fehler(401, `Invalid API Key provided: ${request.headers.authorization}`);
    if ([...this.verboten].some((pfad) => url.pathname.startsWith(pfad))) return fehler(403, "The provided key does not have the required permissions.");
    const form = new URLSearchParams(body);
    if (url.pathname === "/v1/account") return [200, { id: "acct_1E2eBeispiel", charges_enabled: true, business_profile: { name: "Musterfirma" } }];
    if (url.pathname === "/v1/payment_method_configurations") return [200, { data: [STRIPE_ARTEN] }];
    if (url.pathname === "/v1/payment_intents" || url.pathname === "/v1/charges") return [200, { data: [], has_more: false }];
    if (url.pathname === "/v1/balance_transactions") return [200, { data: this.umsaetze(url), has_more: false }];
    const [, id, aktion] = /^\/v1\/checkout\/sessions(?:\/([^/]+))?(?:\/(expire))?$/.exec(url.pathname) ?? [];
    if (request.method === "POST" && !id) return this.stripeAnlegen(request, form);
    if (!id) return url.pathname === "/v1/checkout/sessions" ? [200, { data: [], has_more: false }] : fehler(404, "Unrecognized request URL");
    const zahlung = this.zahlungen.get(id);
    if (!zahlung) return fehler(404, `No such checkout.session: '${id}'`);
    if (aktion && zahlung.zustand !== "offen") return fehler(400, "Only Checkout Sessions with a status in ['open'] can be expired.");
    if (aktion) zahlung.zustand = "zu";
    return [200, this.session(zahlung, url.searchParams.has("expand[]"))];
  }

  private stripeAnlegen(request: IncomingMessage, form: URLSearchParams): [number, unknown] {
    const dauer = Number(form.get("expires_at")) - sekunden();
    if (dauer < 30 * 60 - 60 || dauer > 24 * 3600) return [400, { error: { message: "The `expires_at` timestamp must be between 30 minutes and 24 hours." } }];
    const zahlung = this.neu("stripe", `cs_live_${randomUUID().replaceAll("-", "")}`, String(request.headers["idempotency-key"]), {
      cent: Number(form.get("line_items[0][price_data][unit_amount]")),
      beschreibung: form.get("payment_intent_data[description]") ?? "",
      zurueck: form.get("success_url") ?? "",
      angaben: { rechnung: form.get("payment_intent_data[metadata][rechnung]") ?? "", rechnung_id: form.get("metadata[rechnung_id]") ?? "" },
    });
    return [200, this.session(zahlung, false)];
  }

  private session(z: FalscheZahlung, aufgeklappt: boolean) {
    const begonnen = z.zustand !== "offen" && z.zustand !== "zu";
    const intent = {
      id: `pi_${z.id.slice(8, 20)}`,
      status: z.zustand === "bezahlt" ? "succeeded" : z.zustand === "gescheitert" ? "requires_payment_method" : "processing",
      last_payment_error: z.zustand === "gescheitert" ? { message: "Das Konto ist nicht gedeckt." } : null,
      latest_charge: {
        created: z.erstellt,
        amount: z.cent,
        amount_refunded: z.erstattet,
        disputed: z.widersprochen,
        balance_transaction: z.zustand === "bezahlt" && z.umsatz ? { id: z.umsatz } : null,
        payment_method_details: { type: z.art },
      },
    };
    return {
      id: z.id,
      object: "checkout.session",
      status: z.zustand === "zu" ? "expired" : begonnen ? "complete" : "open",
      payment_status: z.zustand === "bezahlt" ? "paid" : "unpaid",
      amount_total: z.cent,
      currency: "eur",
      url: z.zustand === "offen" ? `${this.url}/bezahlen/${z.id}` : null,
      payment_intent: begonnen ? (aufgeklappt ? intent : intent.id) : null,
    };
  }

  private umsaetze(url: URL) {
    const ab = Number(url.searchParams.get("created[gte]") ?? 0);
    return [...this.zahlungen.values()]
      .filter((z) => z.anbieter === "stripe" && z.zustand === "bezahlt" && z.umsatz && z.erstellt >= ab)
      .map((z) => ({
        id: z.umsatz,
        amount: z.cent,
        fee: gebuehr(z.cent),
        net: z.cent - gebuehr(z.cent),
        created: z.erstellt,
        currency: "eur",
        description: z.beschreibung,
        reporting_category: "charge",
        source: { id: `ch_${z.umsatz.slice(4)}`, billing_details: { name: "Erika Beispiel" }, metadata: z.angaben },
        status: "pending",
        type: "charge",
      }));
  }

  /** Meldung von Stripe zu einer Zahlung, unterschrieben wie im Header Stripe-Signature */
  stripeMeldung(
    id: string,
    { secret = STRIPE_SECRET, zeit = sekunden(), type = "checkout.session.completed" } = {},
  ): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify({ id: `evt_${randomUUID()}`, type, data: { object: { id, object: "checkout.session" } } });
    const v1 = createHmac("sha256", secret).update(`${zeit}.${body}`).digest("hex");
    return { body, headers: { "content-type": "application/json", "stripe-signature": `t=${zeit},v1=${v1}` } };
  }

  // Mollie

  private mollie(request: IncomingMessage, url: URL, body: string): [number, unknown] {
    const fehler = (status: number, detail: string, field?: string): [number, unknown] => [status, { status, title: "Fehler", detail, field }];
    if (request.headers.authorization !== `Bearer ${MOLLIE_KEY}`) return fehler(401, "Missing authentication, or failed to authenticate");
    if (url.pathname === "/v2/profiles/me") return [200, { id: "pfl_e2e4711", name: "Musterfirma", mode: "live" }];
    if (url.pathname === "/v2/methods") return [200, { _embedded: { methods: [{ id: "creditcard" }, { id: "ideal" }] } }];
    const id = url.pathname.split("/")[3];
    if (request.method === "POST") {
      const daten = JSON.parse(body) as {
        amount: { value: string };
        description: string;
        redirectUrl: string;
        webhookUrl?: string;
        metadata: Record<string, string>;
      };
      if (daten.webhookUrl?.includes("intern.example"))
        return fehler(422, "The webhook URL is invalid because it is unreachable from Mollie's point of view", "webhookUrl");
      const zahlung = this.neu("mollie", `tr_${randomUUID().replaceAll("-", "").slice(0, 10)}`, String(request.headers["idempotency-key"]), {
        cent: Math.round(Number(daten.amount.value) * 100),
        beschreibung: daten.description,
        zurueck: daten.redirectUrl,
        angaben: daten.metadata,
      });
      return [201, this.payment(zahlung)];
    }
    const zahlung = this.zahlungen.get(id ?? "");
    if (!zahlung) return fehler(404, `No payment exists with token ${id}.`);
    if (request.method === "DELETE") return fehler(422, "The payment cannot be cancelled");
    return [200, this.payment(zahlung)];
  }

  private payment(z: FalscheZahlung) {
    const STATUS: Record<Zustand, string> = {
      offen: "open",
      zugestimmt: "authorized",
      unterwegs: "pending",
      bezahlt: "paid",
      gescheitert: "failed",
      zu: "expired",
    };
    return {
      id: z.id,
      status: STATUS[z.zustand],
      method: z.art || null,
      amount: { currency: "EUR", value: euro(z.cent) },
      ...(z.zustand === "bezahlt" ? { paidAt: new Date(z.erstellt * 1000).toISOString() } : {}),
      ...(z.erstattet > 0 ? { [z.widersprochen ? "amountChargedBack" : "amountRefunded"]: { currency: "EUR", value: euro(z.erstattet) } } : {}),
      _links: z.zustand === "offen" ? { checkout: { href: `${this.url}/bezahlen/${z.id}`, type: "text/html" } } : {},
    };
  }

  // PayPal

  private paypal(request: IncomingMessage, url: URL, body: string): [number, unknown] {
    const fehler = (status: number, issue: string): [number, unknown] => [status, { name: "ERROR", message: "The request failed.", details: [{ issue }] }];
    if (url.pathname === "/v1/oauth2/token") {
      const basic = Buffer.from(`${PAYPAL_ZUGANG.clientId}:${PAYPAL_ZUGANG.clientSecret}`).toString("base64");
      if (request.headers.authorization !== `Basic ${basic}`) return [401, { error: "invalid_client", error_description: "Client Authentication failed" }];
      return [200, { access_token: "e2e-token", expires_in: 32_400 }];
    }
    if (request.headers.authorization !== "Bearer e2e-token") return fehler(401, "INVALID_TOKEN");
    if (url.pathname === "/v1/reporting/balances")
      return this.verboten.has(url.pathname) ? fehler(403, "PERMISSION_DENIED") : [200, { account_id: "E2EPAYPAL4711" }];
    if (url.pathname === "/v1/reporting/transactions") return [200, { transaction_details: this.paypalUmsaetze(), total_pages: 1 }];
    if (url.pathname === "/v1/notifications/verify-webhook-signature") {
      const daten = JSON.parse(body) as { transmission_sig: string; webhook_id: string };
      return [200, { verification_status: daten.transmission_sig === "echt" && daten.webhook_id === PAYPAL_ZUGANG.webhookId ? "SUCCESS" : "FAILURE" }];
    }
    const [, id, einzug] = /^\/v2\/checkout\/orders(?:\/([^/]+))?(\/capture)?$/.exec(url.pathname) ?? [];
    if (request.method === "POST" && !id) {
      const daten = JSON.parse(body) as {
        purchase_units: { custom_id: string; invoice_id: string; description: string; amount: { value: string } }[];
        payment_source: { paypal: { experience_context: { return_url: string } } };
      };
      const [einheit] = daten.purchase_units;
      const zahlung = this.neu("paypal", randomUUID().replaceAll("-", "").slice(0, 17).toUpperCase(), String(request.headers["paypal-request-id"]), {
        cent: Math.round(Number(einheit!.amount.value) * 100),
        beschreibung: einheit!.description,
        zurueck: daten.payment_source.paypal.experience_context.return_url,
        angaben: { rechnung: einheit!.invoice_id },
      });
      return [200, this.order(zahlung)];
    }
    const zahlung = this.zahlungen.get(id ?? "");
    if (!zahlung) return fehler(404, "INVALID_RESOURCE_ID");
    if (einzug && zahlung.zustand === "bezahlt") return fehler(422, "ORDER_ALREADY_CAPTURED");
    if (einzug && zahlung.zustand !== "zugestimmt") return fehler(422, "ORDER_NOT_APPROVED");
    if (einzug) this.setze(zahlung.id, "bezahlt", "paypal");
    return [einzug ? 201 : 200, this.order(zahlung)];
  }

  private paypalUmsaetze() {
    const eur = (cent: number) => ({ currency_code: "EUR", value: euro(cent) });
    return [...this.zahlungen.values()]
      .filter((z) => z.anbieter === "paypal" && z.zustand === "bezahlt")
      .map((z) => ({
        transaction_info: {
          transaction_id: z.umsatz,
          transaction_event_code: "T0006",
          transaction_initiation_date: new Date(z.erstellt * 1000).toISOString(),
          transaction_amount: eur(z.cent),
          fee_amount: { currency_code: "EUR", value: `-${euro(gebuehr(z.cent))}` },
          transaction_status: "S",
          transaction_subject: z.beschreibung,
          invoice_id: z.angaben.rechnung,
        },
        payer_info: { payer_name: { alternate_full_name: "Erika Beispiel" } },
      }));
  }

  private order(z: FalscheZahlung) {
    const eingezogen = z.zustand === "bezahlt";
    const einzug = {
      id: z.umsatz,
      status: z.erstattet === 0 ? "COMPLETED" : z.erstattet >= z.cent ? "REFUNDED" : "PARTIALLY_REFUNDED",
      create_time: new Date(z.erstellt * 1000).toISOString(),
    };
    const erstattungen = z.erstattet > 0 ? [{ id: "RF1", status: "COMPLETED", amount: { currency_code: "EUR", value: euro(z.erstattet) } }] : undefined;
    return {
      id: z.id,
      status: eingezogen ? "COMPLETED" : z.zustand === "zugestimmt" ? "APPROVED" : "PAYER_ACTION_REQUIRED",
      purchase_units: [
        {
          amount: { currency_code: "EUR", value: euro(z.cent) },
          ...(eingezogen ? { payments: { captures: [einzug], refunds: erstattungen } } : {}),
        },
      ],
      links: eingezogen ? [] : [{ rel: "payer-action", href: `${this.url}/bezahlen/${z.id}` }],
    };
  }
}

const an = { available: true, display_preference: { value: "on" } };
const aus = { available: false, display_preference: { value: "off" } };
const STRIPE_ARTEN = {
  id: "pmc_e2e",
  object: "payment_method_configuration",
  active: true,
  is_default: true,
  name: "Default",
  card: an,
  sepa_debit: an,
  klarna: an,
  giropay: aus,
};
