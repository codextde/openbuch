import { z } from "zod";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { ZahlAdapter, Zahlstand } from "./adapter.ts";
import { AnbieterError, anbieterAnfrage } from "./http.ts";
import { alsBetrag, inCent } from "./betrag.ts";

/*
 * Mollie Payments (https://docs.mollie.com/reference/create-payment). Meldungen unterschreibt Mollie nicht, sie nennen nur die
 * Kennung der Zahlung; den Stand holt OpenBuch danach selbst (https://docs.mollie.com/reference/webhooks).
 */

const zugangSchema = z.object({ apiKey: z.string().min(1) });
type MollieZugang = z.infer<typeof zugangSchema>;

const fehlerSchema = z.object({ detail: z.string(), field: z.string().optional() });

function testschluesselErlaubt(apiKey: string) {
  if (apiKey.startsWith("test_") && !env().MOLLIE_API_URL)
    throw new UserError("Das ist ein Testschlüssel: Kunden könnten damit zum Schein bezahlen. Trag den Live-Schlüssel ein.", { felder: ["apiKey"] });
}

function mollie(zugang: MollieZugang, path: string, { method, json, einmalig }: { method?: "DELETE"; json?: object; einmalig?: string } = {}) {
  testschluesselErlaubt(zugang.apiKey);
  return anbieterAnfrage({
    name: "Mollie",
    url: `${env().MOLLIE_API_URL ?? "https://api.mollie.com"}/v2${path}`,
    method: method ?? (json ? "POST" : "GET"),
    headers: {
      authorization: `Bearer ${zugang.apiKey}`,
      ...(json ? { "content-type": "application/json" } : {}),
      ...(einmalig ? { "idempotency-key": einmalig } : {}),
    },
    ...(json ? { body: JSON.stringify(json) } : {}),
    geheim: [zugang.apiKey],
    grund: (body) => {
      const fehler = fehlerSchema.safeParse(body).data;
      return fehler && [fehler.detail, fehler.field && `(${fehler.field})`].filter(Boolean).join(" ");
    },
  });
}

const betragSchema = z.object({ currency: z.string(), value: z.string() });

const paymentSchema = z.object({
  id: z.string(),
  status: z.enum(["open", "pending", "authorized", "paid", "canceled", "expired", "failed"]),
  method: z.string().nullish(),
  amount: betragSchema,
  amountRefunded: betragSchema.nullish(),
  amountChargedBack: betragSchema.nullish(),
  paidAt: z.string().nullish(),
  details: z.object({ failureMessage: z.string().nullish() }).nullish(),
  _links: z.object({ checkout: z.object({ href: z.string() }).nullish() }),
});

const STATUS: Record<z.infer<typeof paymentSchema>["status"], Zahlstand["status"]> = {
  open: "offen",
  pending: "in_bearbeitung",
  authorized: "in_bearbeitung",
  paid: "bezahlt",
  canceled: "abgelaufen",
  expired: "abgelaufen",
  failed: "fehlgeschlagen",
};

export const mollieZahlung: ZahlAdapter<MollieZugang> = {
  provider: "mollie",
  name: "Mollie",
  link: { url: "https://my.mollie.com/dashboard/developers/api-keys", text: "Mollie-Dashboard" },
  anleitung: "Trag den Live-API-Schlüssel deines Website-Profils ein. Zahlungsarten schaltest du bei Mollie ein und aus.",
  felder: [{ name: "apiKey", label: "API-Schlüssel", hint: "Beginnt mit live_" }],
  meldungen: () => true,
  zugangAus(eingabe, bisher) {
    const apiKey = eingabe.apiKey?.trim() || bisher?.apiKey;
    if (!apiKey) throw new UserError("Der API-Schlüssel von Mollie fehlt.", { felder: ["apiKey"] });
    if (!/^(live|test)_[A-Za-z0-9]{20,}$/.test(apiKey))
      throw new UserError("Das ist kein API-Schlüssel von Mollie. Er beginnt mit live_.", { felder: ["apiKey"] });
    testschluesselErlaubt(apiKey);
    return { apiKey };
  },
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  async pruefen(zugang) {
    const [profil, methoden] = await Promise.all([mollie(zugang, "/profiles/me"), mollie(zugang, "/methods")]);
    const { id, name } = z.object({ id: z.string(), name: z.string() }).parse(profil);
    const { _embedded } = z.object({ _embedded: z.object({ methods: z.array(z.object({ id: z.string() })) }) }).parse(methoden);
    return {
      accountId: id,
      accountName: name,
      keyHint: zugang.apiKey.slice(-4),
      methods: _embedded.methods.map((m) => m.id),
      notes: ["Umsätze ruft OpenBuch bei Mollie nicht ab: Die Zahlung ordnest du zu, wenn die Auszahlung auf dem Bankkonto ankommt."],
    };
  },
  async anlegen(zugang, auftrag) {
    const json = {
      amount: { currency: "EUR", value: alsBetrag(auftrag.betrag) },
      description: auftrag.bezeichnung,
      redirectUrl: auftrag.zurueck,
      locale: auftrag.sprache === "en" ? "en_GB" : "de_DE",
      metadata: { openbuch_zahlung: auftrag.id, rechnung_id: auftrag.rechnungId, rechnung: auftrag.nummer },
    };
    const anlegen = (mehr: object, einmalig: string) => mollie(zugang, "/payments", { json: { ...json, ...mehr }, einmalig });
    // Eine Adresse, die Mollie von außen nicht erreicht, lehnt es ab; dann fragt OpenBuch eben selbst nach dem Ergebnis
    const body = auftrag.meldung
      ? await anlegen({ webhookUrl: auftrag.meldung }, auftrag.id).catch((error: unknown) => {
          if (error instanceof AnbieterError && error.status === 422 && /webhook/i.test(error.message)) return anlegen({}, `${auftrag.id}-ohne`);
          throw error;
        })
      : await anlegen({}, `${auftrag.id}-ohne`);
    const { id, _links } = paymentSchema.parse(body);
    if (!_links.checkout) throw new AnbieterError("Mollie nennt keine Seite zum Bezahlen.", 0);
    return { ref: id, url: _links.checkout.href };
  },
  async stand(zugang, ref) {
    const p = paymentSchema.parse(await mollie(zugang, `/payments/${encodeURIComponent(ref)}`));
    const status = STATUS[p.status];
    return {
      status,
      url: status === "offen" ? (p._links.checkout?.href ?? null) : null,
      betrag: inCent(p.amount.value),
      waehrung: p.amount.currency,
      methode: p.method ?? "",
      buchung: p.id,
      erstattet: [p.amountRefunded, p.amountChargedBack].reduce((summe, b) => summe + ((b && inCent(b.value)) ?? 0), 0),
      grund: p.details?.failureMessage ?? "",
      bezahltAm: p.paidAt ? new Date(p.paidAt) : null,
    };
  },
  // Viele Zahlungsarten lassen sich bei Mollie nicht abbrechen; dann beobachtet OpenBuch die Zahlung weiter
  async abbrechen(zugang, ref) {
    try {
      const body = await mollie(zugang, `/payments/${encodeURIComponent(ref)}`, { method: "DELETE" });
      return STATUS[paymentSchema.parse(body).status] === "abgelaufen";
    } catch (error) {
      if (error instanceof AnbieterError && error.status === 422) return false;
      throw error;
    }
  },
  meldung(_zugang, _headers, body) {
    const id = new URLSearchParams(body).get("id") ?? "";
    return Promise.resolve(/^tr_[A-Za-z0-9]{4,60}$/.test(id) ? { art: "zahlung", ref: id } : { art: "egal" });
  },
};
