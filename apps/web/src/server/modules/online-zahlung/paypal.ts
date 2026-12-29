import { z } from "zod";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { ZahlAdapter, Zahlstand } from "./adapter.ts";
import { alsBetrag, inCent } from "./betrag.ts";
import { AnbieterError, anbieterAnfrage } from "./http.ts";

/*
 * PayPal Orders (https://developer.paypal.com/docs/api/orders/v2/) mit der App des Nutzers. Der Kunde stimmt bei PayPal zu, den
 * Betrag zieht erst OpenBuch ein (capture): So zahlt niemand, wenn die Rechnung inzwischen anders bezahlt ist. Eine Bestellung
 * ohne Einzug verfällt von selbst.
 */

const zugangSchema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1), webhookId: z.string().default("") });
type PayPalZugang = z.infer<typeof zugangSchema>;

const fehlerSchema = z.object({
  message: z.string().optional(),
  error_description: z.string().optional(),
  details: z.array(z.object({ issue: z.string().optional() })).optional(),
});

const host = () => env().PAYPAL_API_URL ?? "https://api-m.paypal.com";

const grund = (body: unknown) => {
  const fehler = fehlerSchema.safeParse(body).data;
  return [fehler?.details?.[0]?.issue, fehler?.message ?? fehler?.error_description].filter(Boolean).join(": ");
};

async function token({ clientId, clientSecret }: PayPalZugang): Promise<string> {
  const body = await anbieterAnfrage({
    name: "PayPal",
    url: `${host()}/v1/oauth2/token`,
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    geheim: [clientSecret, clientId],
    grund,
  });
  return z.object({ access_token: z.string().min(1) }).parse(body).access_token;
}

async function paypal(zugang: PayPalZugang, path: string, { json, einmalig }: { json?: object; einmalig?: string } = {}) {
  const bearer = await token(zugang);
  return anbieterAnfrage({
    name: "PayPal",
    url: `${host()}${path}`,
    method: json ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${bearer}`,
      "content-type": "application/json",
      ...(einmalig ? { "paypal-request-id": einmalig } : {}),
    },
    ...(json ? { body: JSON.stringify(json) } : {}),
    geheim: [bearer, zugang.clientSecret],
    grund,
  });
}

const betragSchema = z.object({ currency_code: z.string(), value: z.string() });

const captureSchema = z.object({
  id: z.string(),
  status: z.string(),
  create_time: z.string().nullish(),
  status_details: z.object({ reason: z.string().nullish() }).nullish(),
});

const orderSchema = z.object({
  id: z.string(),
  status: z.string(),
  purchase_units: z
    .array(
      z.object({
        amount: betragSchema.nullish(),
        payments: z
          .object({ captures: z.array(captureSchema).nullish(), refunds: z.array(z.object({ status: z.string(), amount: betragSchema })).nullish() })
          .nullish(),
      }),
    )
    .nullish(),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).nullish(),
});
type Order = z.infer<typeof orderSchema>;
type Einheit = NonNullable<Order["purchase_units"]>[number];

const seite = ({ links }: Order) => links?.find((l) => l.rel === "payer-action" || l.rel === "approve")?.href ?? null;

const EINZUG: Record<string, Zahlstand["status"]> = {
  COMPLETED: "bezahlt",
  PARTIALLY_REFUNDED: "bezahlt",
  REFUNDED: "bezahlt",
  REVERSED: "bezahlt",
  PENDING: "in_bearbeitung",
  DECLINED: "fehlgeschlagen",
  FAILED: "fehlgeschlagen",
};

/** PayPal nennt Erstattungen einzeln; ganz erstattet oder zurückgebucht sagt schon der Stand des Einzugs */
function erstattet(einheit: Einheit | undefined, betrag: number): number {
  const { captures, refunds } = einheit?.payments ?? {};
  if (["REFUNDED", "REVERSED"].includes(captures?.[0]?.status ?? "")) return betrag;
  return (refunds ?? []).filter((r) => r.status === "COMPLETED").reduce((summe, r) => summe + (inCent(r.amount.value) ?? 0), 0);
}

function zahlstand(order: Order): Zahlstand {
  const [einheit] = order.purchase_units ?? [];
  const einzug = einheit?.payments?.captures?.[0];
  const status = einzug ? (EINZUG[einzug.status] ?? "in_bearbeitung") : order.status === "VOIDED" ? "abgelaufen" : "offen";
  const betrag = einheit?.amount ? inCent(einheit.amount.value) : null;
  return {
    status,
    url: status === "offen" ? seite(order) : null,
    betrag,
    waehrung: einheit?.amount?.currency_code ?? null,
    methode: einzug ? "paypal" : "",
    buchung: einzug?.id ?? null,
    erstattet: erstattet(einheit, betrag ?? 0),
    grund: einzug?.status_details?.reason ?? "",
    bezahltAm: status === "bezahlt" && einzug?.create_time ? new Date(einzug.create_time) : null,
  };
}

const VERFALLEN: Zahlstand = {
  status: "abgelaufen",
  url: null,
  betrag: null,
  waehrung: null,
  methode: "",
  buchung: null,
  erstattet: 0,
  grund: "",
  bezahltAm: null,
};

const mitStatus = (status: number) => (error: unknown) => {
  if (error instanceof AnbieterError && error.status === status) return null;
  throw error;
};

const orderPfad = (ref: string) => `/v2/checkout/orders/${encodeURIComponent(ref)}`;

async function holen(zugang: PayPalZugang, ref: string): Promise<Order | null> {
  const body = await paypal(zugang, orderPfad(ref)).catch(mitStatus(404));
  return body === null ? null : orderSchema.parse(body);
}

/** Kopfzeilen, mit denen PayPal eine Meldung unterschreibt, unter den Namen der Prüfung */
const UNTERSCHRIFT = {
  auth_algo: "paypal-auth-algo",
  cert_url: "paypal-cert-url",
  transmission_id: "paypal-transmission-id",
  transmission_sig: "paypal-transmission-sig",
  transmission_time: "paypal-transmission-time",
} as const;

const ereignisSchema = z.object({
  event_type: z.string(),
  resource: z.object({
    id: z.string(),
    supplementary_data: z.object({ related_ids: z.object({ order_id: z.string().nullish() }).nullish() }).nullish(),
  }),
});

function alsJson(text: string): object | null {
  try {
    const wert: unknown = JSON.parse(text);
    return typeof wert === "object" ? wert : null;
  } catch {
    return null;
  }
}

export const paypalZahlung: ZahlAdapter<PayPalZugang> = {
  provider: "paypal",
  name: "PayPal",
  link: { url: "https://developer.paypal.com/dashboard/applications/live", text: "PayPal Developer Dashboard" },
  anleitung: "Leg im Developer Dashboard unter Live eine App an und trag ihre Zugangsdaten ein. Du brauchst dafür ein Geschäftskonto.",
  felder: [
    { name: "clientId", label: "Client-ID", hint: "Aus der App, Umgebung Live" },
    { name: "clientSecret", label: "Secret", hint: "Steht in derselben App" },
    { name: "webhookId", label: "Webhook-ID", hint: "Aus der App; damit kommt das Ergebnis einer Zahlung sofort an", optional: true },
  ],
  meldungen: (zugang) => zugang.webhookId !== "",
  zugangAus(eingabe, bisher) {
    const clientId = eingabe.clientId?.trim() || bisher?.clientId;
    const clientSecret = eingabe.clientSecret?.trim() || bisher?.clientSecret;
    if (!clientId) throw new UserError("Die Client-ID der PayPal-App fehlt.", { felder: ["clientId"] });
    if (!clientSecret) throw new UserError("Das Secret der PayPal-App fehlt.", { felder: ["clientSecret"] });
    return { clientId, clientSecret, webhookId: eingabe.webhookId?.trim() || bisher?.webhookId || "" };
  },
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  async pruefen(zugang) {
    await token(zugang);
    // Dieselbe Kennung wie beim Abruf der Umsätze; ohne „Transaction Search“ nennt PayPal sie nicht
    const konto = await paypal(zugang, "/v1/reporting/balances").catch(mitStatus(403));
    const accountId = z.object({ account_id: z.string().min(1) }).safeParse(konto).data?.account_id;
    return {
      accountId: accountId ?? zugang.clientId.slice(-12),
      accountName: "",
      keyHint: zugang.clientId.slice(-4),
      methods: ["paypal"],
      notes: accountId ? [] : ["Der App fehlt „Transaction Search“. OpenBuch kann die Umsätze dann nicht abrufen und Zahlungen nicht selbst buchen."],
    };
  },
  async anlegen(zugang, auftrag) {
    const body = await paypal(zugang, "/v2/checkout/orders", {
      einmalig: auftrag.id,
      json: {
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: auftrag.id,
            invoice_id: auftrag.kennung,
            description: auftrag.bezeichnung,
            amount: { currency_code: "EUR", value: alsBetrag(auftrag.betrag) },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              user_action: "PAY_NOW",
              shipping_preference: "NO_SHIPPING",
              locale: auftrag.sprache === "en" ? "en-GB" : "de-DE",
              return_url: auftrag.zurueck,
              cancel_url: auftrag.zurueck,
            },
          },
        },
      },
    });
    const order = orderSchema.parse(body);
    const url = seite(order);
    if (!url) throw new AnbieterError("PayPal nennt keine Seite zum Bezahlen.", 0);
    return { ref: order.id, url };
  },
  async stand(zugang, ref, einziehen) {
    const order = await holen(zugang, ref);
    if (!order) return VERFALLEN;
    if (order.status !== "APPROVED" || !einziehen) return zahlstand(order);
    // Lehnt PayPal den Einzug ab, etwa bei einer gesperrten Karte, bleibt die Zahlung offen, und der Kunde kann neu wählen
    // Ein zweiter Einzug scheitert bei PayPal ebenso mit 422
    await paypal(zugang, `${orderPfad(ref)}/capture`, { json: {} }).catch(mitStatus(422));
    return zahlstand((await holen(zugang, ref)) ?? order);
  },
  // Ohne Einzug bucht PayPal nichts ab, und OpenBuch zieht nur eine offene Zahlung ein
  abbrechen: () => Promise.resolve(true),
  async meldung(zugang, headers, body, bekannt) {
    const ereignis = alsJson(body);
    if (!zugang.webhookId || !ereignis) return { art: "ungueltig" };
    const unterschrift = Object.fromEntries(Object.entries(UNTERSCHRIFT).map(([feld, name]) => [feld, headers.get(name) ?? ""]));
    if (Object.values(unterschrift).includes("")) return { art: "ungueltig" };
    const { event_type: art = "", resource } = ereignisSchema.safeParse(ereignis).data ?? {};
    const ref = art.startsWith("CHECKOUT.ORDER.") ? resource?.id : resource?.supplementary_data?.related_ids?.order_id;
    // Die Unterschrift prüft nur PayPal selbst: Für eine Bestellung, die es hier nicht gibt, geht keine Anfrage hinaus
    if (!ref || !(await bekannt(ref))) return { art: "egal" };
    const antwort = await paypal(zugang, "/v1/notifications/verify-webhook-signature", {
      json: { ...unterschrift, webhook_id: zugang.webhookId, webhook_event: ereignis },
    }).catch(mitStatus(400));
    if (z.object({ verification_status: z.string() }).safeParse(antwort).data?.verification_status !== "SUCCESS") return { art: "ungueltig" };
    return { art: "zahlung", ref };
  },
};
