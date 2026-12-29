import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { istStripeTestschluessel, stripeKontokennung } from "../../../lib/stripe-testkonto.ts";
import type { Meldung, ZahlAdapter, Zahlstand } from "./adapter.ts";
import { AnbieterError, anbieterAnfrage } from "./http.ts";

/*
 * Stripe Checkout mit dem eigenen, eingeschränkten Schlüssel des Nutzers (https://docs.stripe.com/api/checkout/sessions).
 * Welche Zahlungsarten der Kunde sieht, stellt der Nutzer im Dashboard von Stripe ein. Die Nummer der Rechnung steht als
 * Beschreibung am Payment Intent und kommt so in den Verwendungszweck des Umsatzes (zahlungsdienstleister/stripe.ts).
 */

const VERSION = "2026-12-16.endive";
const SCHLUESSEL = /^(rk|sk)_(live|test)_[A-Za-z0-9]{8,}$/;
/** Ältere Meldungen nimmt OpenBuch nicht an, wie die Bibliotheken von Stripe (https://docs.stripe.com/webhooks/signature) */
const MELDUNG_SEKUNDEN = 300;

const zugangSchema = z.object({ apiKey: z.string().min(1), webhookSecret: z.string().default("") });
type StripeZugang = z.infer<typeof zugangSchema>;

const fehlerSchema = z.object({ error: z.object({ message: z.string() }) });

function testschluesselErlaubt(apiKey: string) {
  if (istStripeTestschluessel(apiKey) && !env().STRIPE_ALLOW_TEST_KEYS)
    throw new UserError("Das ist ein Schlüssel des Testmodus: Kunden könnten damit zum Schein bezahlen. Trag einen Live-Schlüssel ein.", {
      felder: ["apiKey"],
    });
}

function stripe(zugang: StripeZugang, path: string, { form, einmalig }: { form?: Record<string, string>; einmalig?: string } = {}) {
  testschluesselErlaubt(zugang.apiKey);
  return anbieterAnfrage({
    name: "Stripe",
    url: `${env().STRIPE_API_URL ?? "https://api.stripe.com"}${path}`,
    method: form ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${zugang.apiKey}`,
      "stripe-version": VERSION,
      ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      ...(einmalig ? { "idempotency-key": einmalig } : {}),
    },
    ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    geheim: [zugang.apiKey],
    grund: (body) => fehlerSchema.safeParse(body).data?.error.message,
  });
}

const accountSchema = z.object({
  id: z.string(),
  charges_enabled: z.boolean().nullish(),
  business_profile: z.object({ name: z.string().nullish() }).nullish(),
  settings: z.object({ dashboard: z.object({ display_name: z.string().nullish() }).nullish() }).nullish(),
});

const einstellungSchema = z.object({ available: z.boolean(), display_preference: z.object({ value: z.string() }) });
const konfigurationen = z.object({ data: z.array(z.looseObject({ active: z.boolean(), is_default: z.boolean() })) });

const VERBOTEN = 403;

/** Ergebnis einer Frage, für die dem Schlüssel das Recht fehlen darf; null ohne Recht */
const wennErlaubt = <T>(frage: Promise<T>): Promise<T | null> =>
  frage.catch((error: unknown) => {
    if (error instanceof AnbieterError && error.status === VERBOTEN) return null;
    throw error;
  });

async function zahlungsarten(zugang: StripeZugang): Promise<string[] | null> {
  const body = await wennErlaubt(stripe(zugang, "/v1/payment_method_configurations?limit=100"));
  if (body === null) return null;
  const { data } = konfigurationen.parse(body);
  const standard = data.find((k) => k.is_default && k.active) ?? data.find((k) => k.active);
  return Object.entries(standard ?? {}).flatMap(([art, wert]) => {
    const einstellung = einstellungSchema.safeParse(wert).data;
    return einstellung?.available && einstellung.display_preference.value === "on" ? [art] : [];
  });
}

const chargeSchema = z.object({
  created: z.number(),
  amount: z.number().int().nullish(),
  amount_refunded: z.number().int().nullish(),
  /** Der Kunde hat der Zahlung bei seiner Bank widersprochen; Stripe zieht den Betrag dann gleich wieder ab */
  disputed: z.boolean().nullish(),
  balance_transaction: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
  payment_method_details: z.object({ type: z.string() }).nullish(),
});

const sessionSchema = z.object({
  id: z.string(),
  status: z.enum(["open", "complete", "expired"]).nullable(),
  payment_status: z.enum(["paid", "unpaid", "no_payment_required"]),
  amount_total: z.number().int().nullable(),
  currency: z.string().nullable(),
  url: z.string().nullish(),
  payment_intent: z
    .union([
      z.string(),
      z.object({
        status: z.string(),
        last_payment_error: z.object({ message: z.string().nullish() }).nullish(),
        latest_charge: z.union([z.string(), chargeSchema]).nullish(),
      }),
    ])
    .nullish(),
});
type Session = z.infer<typeof sessionSchema>;

const ANGABEN = "expand[]=payment_intent.latest_charge.balance_transaction";

async function session(zugang: StripeZugang, ref: string): Promise<Session> {
  const path = `/v1/checkout/sessions/${encodeURIComponent(ref)}`;
  // Ohne Leserecht auf die Zahlung nennt Stripe wenigstens, ob bezahlt ist
  return sessionSchema.parse((await wennErlaubt(stripe(zugang, `${path}?${ANGABEN}`))) ?? (await stripe(zugang, path)));
}

const GESCHEITERT = new Set(["requires_payment_method", "canceled"]);

function statusVon({ status, payment_status, payment_intent }: Session): Zahlstand["status"] {
  if (status === "expired") return "abgelaufen";
  if (status !== "complete") return "offen";
  if (payment_status === "paid") return "bezahlt";
  // Lastschrift: Der Kunde ist fertig, das Geld kommt erst Tage später oder gar nicht
  const intent = typeof payment_intent === "object" ? payment_intent : null;
  return intent && GESCHEITERT.has(intent.status) ? "fehlgeschlagen" : "in_bearbeitung";
}

function zahlstand(s: Session): Zahlstand {
  const intent = typeof s.payment_intent === "object" ? s.payment_intent : null;
  const charge = typeof intent?.latest_charge === "object" ? intent.latest_charge : null;
  const umsatz = charge?.balance_transaction;
  const status = statusVon(s);
  return {
    status,
    url: status === "offen" ? (s.url ?? null) : null,
    betrag: s.amount_total,
    waehrung: s.currency?.toUpperCase() ?? null,
    methode: charge?.payment_method_details?.type ?? "",
    buchung: typeof umsatz === "string" ? umsatz : (umsatz?.id ?? null),
    erstattet: (charge?.disputed ? charge.amount : charge?.amount_refunded) ?? 0,
    grund: intent?.last_payment_error?.message ?? "",
    bezahltAm: status === "bezahlt" && charge ? new Date(charge.created * 1000) : null,
  };
}

/** Header „t=…,v1=…“: HMAC-SHA256 über Zeit und Rohtext, mehrere Unterschriften beim Wechsel des Geheimnisses */
export function stripeSignaturGueltig(header: string, body: string, secret: string, now = Date.now()): boolean {
  const teile = header.split(",").map((teil) => teil.trim().split("=", 2));
  const zeit = teile.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d{1,12}$/.test(zeit) || Math.abs(now / 1000 - Number(zeit)) > MELDUNG_SEKUNDEN) return false;
  const erwartet = createHmac("sha256", secret).update(`${zeit}.${body}`).digest();
  return teile.some(([name, wert]) => {
    if (name !== "v1" || !/^[0-9a-f]{64}$/i.test(wert ?? "")) return false;
    return timingSafeEqual(Buffer.from(wert!, "hex"), erwartet);
  });
}

const ereignisSchema = z.object({ type: z.string(), data: z.object({ object: z.object({ id: z.string() }) }) });

export const stripeZahlung: ZahlAdapter<StripeZugang> = {
  provider: "stripe",
  name: "Stripe",
  link: { url: "https://dashboard.stripe.com/apikeys", text: "Stripe-Dashboard" },
  anleitung:
    "Leg in deinem Stripe-Konto einen eingeschränkten Schlüssel an: Schreiben auf Checkout Sessions, Lesen auf Payment Intents, Charges, Balance, Konto und Payment Method Configurations. Zahlungsarten schaltest du bei Stripe ein und aus.",
  felder: [
    { name: "apiKey", label: "API-Schlüssel", hint: "Beginnt mit rk_live_" },
    {
      name: "webhookSecret",
      label: "Signaturgeheimnis des Webhooks",
      hint: "Beginnt mit whsec_; damit kommt das Ergebnis einer Zahlung sofort an",
      optional: true,
    },
  ],
  meldungen: (zugang) => zugang.webhookSecret !== "",
  zugangAus(eingabe, bisher) {
    const apiKey = eingabe.apiKey?.trim() || bisher?.apiKey;
    if (!apiKey) throw new UserError("Der API-Schlüssel von Stripe fehlt.", { felder: ["apiKey"] });
    if (!SCHLUESSEL.test(apiKey))
      throw new UserError("Das ist kein API-Schlüssel von Stripe. Er beginnt mit rk_live_, der öffentliche Schlüssel pk_ reicht nicht.", {
        felder: ["apiKey"],
      });
    testschluesselErlaubt(apiKey);
    const webhookSecret = eingabe.webhookSecret?.trim() || bisher?.webhookSecret || "";
    if (webhookSecret && !/^whsec_[A-Za-z0-9+/=_-]{8,}$/.test(webhookSecret))
      throw new UserError("Das Signaturgeheimnis beginnt mit whsec_. Du findest es bei Stripe am Webhook.", { felder: ["webhookSecret"] });
    return { apiKey, webhookSecret };
  },
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  async pruefen(zugang) {
    const konto = accountSchema.parse(await stripe(zugang, "/v1/account"));
    if ((await wennErlaubt(stripe(zugang, "/v1/checkout/sessions?limit=1"))) === null)
      throw new UserError("Der Schlüssel darf keine Checkout Sessions anlegen. Gib ihm bei Stripe das Recht „Schreiben“ darauf.", { felder: ["apiKey"] });
    const [arten, zahlungen] = await Promise.all([
      zahlungsarten(zugang),
      wennErlaubt(stripe(zugang, "/v1/payment_intents?limit=1&expand[]=data.latest_charge.balance_transaction")),
    ]);
    return {
      accountId: stripeKontokennung(konto.id, zugang.apiKey),
      accountName: konto.business_profile?.name || konto.settings?.dashboard?.display_name || "",
      keyHint: zugang.apiKey.slice(-4),
      methods: arten ?? [],
      notes: [
        ...(konto.charges_enabled === false ? ["Stripe nimmt für dieses Konto noch keine Zahlungen an. Schließ dort die Einrichtung ab."] : []),
        ...(zahlungen === null
          ? ["Der Schlüssel darf Zahlungen nicht lesen (Payment Intents, Charges, Balance). OpenBuch findet den Umsatz dann nur über die Rechnungsnummer."]
          : []),
        ...(arten === null ? ["Der Schlüssel darf die Zahlungsarten nicht lesen (Payment Method Configurations)."] : []),
      ],
    };
  },
  async anlegen(zugang, auftrag) {
    const angaben = { openbuch_zahlung: auftrag.id, rechnung_id: auftrag.rechnungId, rechnung: auftrag.nummer };
    const metadaten = Object.entries(angaben).flatMap(([name, wert]) => [
      [`metadata[${name}]`, wert],
      [`payment_intent_data[metadata][${name}]`, wert],
    ]);
    const body = await stripe(zugang, "/v1/checkout/sessions", {
      einmalig: auftrag.id,
      form: {
        mode: "payment",
        submit_type: "pay",
        locale: auftrag.sprache,
        client_reference_id: auftrag.id,
        expires_at: String(Math.floor(auftrag.ablauf.getTime() / 1000)),
        success_url: auftrag.zurueck,
        cancel_url: auftrag.zurueck,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "eur",
        "line_items[0][price_data][unit_amount]": String(auftrag.betrag),
        "line_items[0][price_data][product_data][name]": auftrag.bezeichnung,
        "payment_intent_data[description]": auftrag.bezeichnung,
        ...Object.fromEntries(metadaten),
      },
    });
    const { id, url } = sessionSchema.parse(body);
    if (!url) throw new AnbieterError("Stripe nennt keine Seite zum Bezahlen.", 0);
    return { ref: id, url };
  },
  stand: async (zugang, ref) => zahlstand(await session(zugang, ref)),
  async abbrechen(zugang, ref) {
    const body = await stripe(zugang, `/v1/checkout/sessions/${encodeURIComponent(ref)}/expire`, { form: {} });
    return sessionSchema.parse(body).status === "expired";
  },
  meldung(zugang, headers, body): Promise<Meldung> {
    if (!zugang.webhookSecret || !stripeSignaturGueltig(headers.get("stripe-signature") ?? "", body, zugang.webhookSecret))
      return Promise.resolve({ art: "ungueltig" });
    const ereignis = ereignisSchema.safeParse(JSON.parse(body)).data;
    return Promise.resolve(ereignis?.type.startsWith("checkout.session.") ? { art: "zahlung", ref: ereignis.data.object.id } : { art: "egal" });
  },
};
