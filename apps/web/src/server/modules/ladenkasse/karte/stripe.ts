import { z } from "zod";
import { env } from "../../../env.ts";
import { kartenAnfrage } from "./http.ts";
import { KarteAbgelehntError, type Kartenanbieter, type Kartengeraet, type Kartenstand, KarteUnklarError } from "./schnittstelle.ts";

/*
 * Stripe Terminal vom Server aus (https://docs.stripe.com/terminal/payments/collect-card-payment?terminal-sdk-platform=server-driven).
 * Der Betrag steht in einem PaymentIntent, und nur dessen Stand „succeeded“ heißt bezahlt. Bevor die Kasse eine Zahlung für
 * gescheitert erklärt, storniert sie ihn: Danach kann Stripe ihn nicht mehr abbuchen.
 */

/** Feste Fassung der Schnittstelle: Ein Update im Konto ändert nichts an der Kasse */
const FASSUNG = "2026-09-30.endive";

const fehlerSchema = z.object({ error: z.object({ code: z.string().catch(""), message: z.string().catch("") }) });
function grund(antwort: unknown): { code: string; text: string } {
  const e = fehlerSchema.safeParse(antwort).data?.error;
  return { code: e?.code ?? "", text: e?.message ?? "" };
}

const ids = z.union([z.string(), z.object({ id: z.string() }).transform((o) => o.id)]).nullish();
const geraetSchema = z.object({
  id: z.string().min(1),
  label: z.string().nullish(),
  device_type: z.string().catch(""),
  livemode: z.boolean(),
  status: z.string().nullish(),
  action: z.object({ status: z.string(), failure_code: z.string().nullish(), process_payment_intent: z.object({ payment_intent: ids }).nullish() }).nullish(),
});
const geraeteSchema = z.object({ data: z.array(geraetSchema), has_more: z.boolean().catch(false) });
const zahlungSchema = z.object({ id: z.string().min(1), status: z.string(), amount_received: z.number().int(), currency: z.string() });
type Zahlung = z.infer<typeof zahlungSchema>;

const GRUND: Record<string, string> = {
  card_declined: "Die Bank hat die Karte abgelehnt.",
  customer_canceled: "Der Kunde hat am Gerät abgebrochen.",
  terminal_reader_timeout: "Am Gerät ist die Zeit abgelaufen.",
  connection_error: "Das Gerät hatte keine Verbindung zu Stripe.",
};

export interface StripeZugang {
  schluessel: string;
  geraet: string;
}

export function stripeKarten({ schluessel, geraet }: StripeZugang): Kartenanbieter {
  const frage = (pfad: string, felder?: Record<string, string>, kopf: Record<string, string> = {}) =>
    kartenAnfrage({
      anbieter: "Stripe",
      url: `${env().STRIPE_API_URL ?? "https://api.stripe.com"}/v1${pfad}`,
      schluessel,
      grund,
      kopf: { "stripe-version": FASSUNG, ...(felder ? { "content-type": "application/x-www-form-urlencoded", ...kopf } : {}) },
      ...(felder ? { method: "POST" as const, body: new URLSearchParams(felder).toString() } : {}),
    });
  const lies = <T>(schema: z.ZodType<T>, antwort: unknown): T => {
    const gelesen = schema.safeParse(antwort);
    if (!gelesen.success) throw new KarteUnklarError("Stripe hat etwas Unerwartetes geantwortet.");
    return gelesen.data;
  };
  const amGeraet = `/terminal/readers/${encodeURIComponent(geraet)}`;
  const ladeZahlung = async (kennung: string): Promise<Zahlung> => lies(zahlungSchema, await frage(`/payment_intents/${encodeURIComponent(kennung)}`));

  /** Nimmt Stripe die Zahlung aus der Hand. Hat die Karte gerade doch bezahlt, lehnt Stripe ab, und die Zahlung gilt */
  async function storniere(kennung: string): Promise<Zahlung> {
    return frage(`/payment_intents/${encodeURIComponent(kennung)}/cancel`, {}).then(
      (antwort) => lies(zahlungSchema, antwort),
      (error: unknown) => {
        if (error instanceof KarteAbgelehntError) return ladeZahlung(kennung);
        throw error;
      },
    );
  }

  const bezahlt = (zahlung: Zahlung, betrag: number): boolean => {
    if (zahlung.status !== "succeeded") return false;
    if (zahlung.currency === "eur" && zahlung.amount_received === betrag) return true;
    throw new KarteUnklarError(
      "Stripe hat einen anderen Betrag abgebucht als an der Kasse steht. Erstatte ihn im Stripe-Dashboard und tippe auf „Nicht bezahlt“.",
    );
  };

  return {
    name: "Stripe",
    // Ein PaymentIntent allein belastet nichts; gespeichert ist er, bevor das Gerät ihn bekommt
    ohneKennungNichtGestartet: true,
    async geraete(): Promise<Kartengeraet[]> {
      const { data } = lies(geraeteSchema, await frage("/terminal/readers?limit=100"));
      return data.map((g) => ({
        id: g.id,
        name: g.label || g.id,
        umgebung: g.livemode ? "echt" : "test",
        hinweis: g.status === "offline" ? "Das Gerät ist gerade nicht verbunden." : "",
      }));
    },
    async starte({ id, betrag, zweck }, merke) {
      const felder = {
        amount: String(betrag),
        currency: "eur",
        "allowed_payment_method_types[]": "card_present",
        capture_method: "automatic",
        description: zweck,
      };
      const zahlung = lies(zahlungSchema, await frage("/payment_intents", felder, { "idempotency-key": `openbuch-${id}` }));
      await merke(zahlung.id);
      const auftrag = { payment_intent: zahlung.id, "process_config[skip_tipping]": "true", "process_config[enable_customer_cancellation]": "true" };
      await frage(`${amGeraet}/process_payment_intent`, auftrag, { "idempotency-key": `openbuch-${id}-geraet` }).catch(async (error: unknown) => {
        if (error instanceof KarteAbgelehntError) await storniere(zahlung.id);
        throw error;
      });
    },
    async stand({ kennung, betrag }): Promise<Kartenstand> {
      const zahlung = await ladeZahlung(kennung);
      if (bezahlt(zahlung, betrag)) return { stand: "bezahlt" };
      if (zahlung.status === "canceled") return { stand: "gescheitert", grund: "Die Karte wurde nicht belastet." };
      if (["processing", "requires_capture"].includes(zahlung.status)) return { stand: "laeuft", hinweis: "Stripe bucht die Zahlung gerade." };
      const { action } = lies(geraetSchema, await frage(amGeraet));
      const unsere = action?.process_payment_intent?.payment_intent === kennung ? action : null;
      if (unsere?.status === "in_progress") return { stand: "laeuft", hinweis: "" };
      // Abgelehnt, abgebrochen oder nie angekommen. Erst wenn Stripe storniert hat, ist sicher, dass nichts mehr kommt
      const danach = await storniere(kennung);
      if (bezahlt(danach, betrag)) return { stand: "bezahlt" };
      if (danach.status !== "canceled") return { stand: "laeuft", hinweis: "Stripe bucht die Zahlung gerade." };
      return { stand: "gescheitert", grund: GRUND[unsere?.failure_code ?? ""] ?? "Die Karte wurde nicht belastet." };
    },
    async brichAb(kennung) {
      await frage(`${amGeraet}/cancel_action`, {});
      if (kennung) await storniere(kennung);
    },
  };
}
