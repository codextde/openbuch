import { apiBetragInCent } from "@haben/import";
import { z } from "zod";
import { env } from "../../../env.ts";
import { kartenAnfrage } from "./http.ts";
import { KarteAbgelehntError, type Kartenanbieter, type Kartengeraet, type Kartenstand, KarteUnklarError } from "./schnittstelle.ts";

/*
 * SumUp Solo über die Cloud-Schnittstelle (https://developer.sumup.com/terminal-payments/cloud-api). Das Gerät bekommt den
 * Betrag über das Internet; ob bezahlt ist, sagt danach die Transaktion. SumUp bietet dafür auch einen Aufruf von außen an,
 * den braucht ein OpenBuch im eigenen Netz nicht: Die Kasse fragt selbst nach.
 */

const fehlerSchema = z.object({
  errors: z.union([z.object({ type: z.string().catch(""), detail: z.string().catch("") }), z.array(z.unknown())]).optional(),
  error_code: z.string().optional(),
  message: z.string().optional(),
  detail: z.string().optional(),
  title: z.string().optional(),
});
function grund(antwort: unknown): { code: string; text: string } {
  const e = fehlerSchema.safeParse(antwort).data;
  const innen = e?.errors && !Array.isArray(e.errors) ? e.errors : null;
  return { code: innen?.type ?? e?.error_code ?? "", text: innen?.detail ?? e?.detail ?? e?.message ?? e?.title ?? "" };
}

const haendlerSchema = z.object({ sandbox: z.boolean().optional(), default_currency: z.string() });
const geraeteSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      status: z.string(),
      device: z.object({ identifier: z.string().catch(""), model: z.string().catch("") }),
    }),
  ),
});
const auftragSchema = z.object({ data: z.object({ client_transaction_id: z.string().min(1), checkout_id: z.string().min(1).optional() }) });
const transaktionSchema = z.object({ status: z.string(), amount: z.number(), currency: z.string() });
const checkoutSchema = z.object({ data: z.object({ status: z.string() }) });

const HINWEIS: Record<string, string> = {
  processing: "Das Gerät bestätigt die Kopplung noch.",
  expired: "Die Kopplung ist abgelaufen. Kopple das Gerät noch einmal.",
  unknown: "SumUp kennt den Stand des Geräts nicht.",
};

export interface SumupZugang {
  schluessel: string;
  haendler: string;
  geraet: string;
}

export function sumupKarten({ schluessel, haendler, geraet }: SumupZugang): Kartenanbieter {
  const frage = (pfad: string, body?: unknown) =>
    kartenAnfrage({
      anbieter: "SumUp",
      url: `${env().SUMUP_API_URL ?? "https://api.sumup.com"}${pfad}`,
      schluessel,
      grund,
      ...(body === undefined ? {} : { method: "POST" as const, body: JSON.stringify(body), kopf: { "content-type": "application/json" } }),
    });
  const konto = `/merchants/${encodeURIComponent(haendler)}`;
  const amGeraet = `/v0.1${konto}/readers/${encodeURIComponent(geraet)}`;

  /** Transaktion zur Zahlung; null, solange das Gerät noch keine begonnen hat */
  async function transaktion(id: string) {
    const antwort = await frage(`/v2.1${konto}/transactions?${new URLSearchParams({ client_transaction_id: id })}`).catch((error: unknown) => {
      if (error instanceof KarteAbgelehntError && error.status === 404) return null;
      throw error;
    });
    if (antwort === null) return null;
    const gelesen = transaktionSchema.safeParse(antwort);
    if (!gelesen.success) throw new KarteUnklarError("SumUp hat etwas Unerwartetes geantwortet.");
    return gelesen.data;
  }

  return {
    name: "SumUp",
    ohneKennungNichtGestartet: false,
    async geraete(): Promise<Kartengeraet[]> {
      const h = haendlerSchema.safeParse(await frage(`/v1${konto}`));
      if (!h.success) throw new KarteUnklarError("SumUp hat zu deiner Händlernummer etwas Unerwartetes geantwortet.");
      if (h.data.default_currency !== "EUR")
        throw new KarteAbgelehntError(`Dein Konto bei SumUp läuft in ${h.data.default_currency}, die Kasse rechnet nur in Euro.`, 0);
      const liste = geraeteSchema.safeParse(await frage(`/v0.1${konto}/readers`));
      if (!liste.success) throw new KarteUnklarError("SumUp hat zu deinen Geräten etwas Unerwartetes geantwortet.");
      const umgebung = h.data.sandbox ? "test" : "echt";
      return liste.data.items.map((g) => ({
        id: g.id,
        name: g.name || g.device.identifier || g.id,
        umgebung,
        hinweis: g.status === "paired" ? "" : (HINWEIS[g.status] ?? g.status),
      }));
    },
    async kopple(code, name) {
      await frage(`/v0.1${konto}/readers`, { pairing_code: code, name });
    },
    async starte({ betrag, zweck }, merke) {
      const body = { total_amount: { currency: "EUR", minor_unit: 2, value: betrag }, description: zweck };
      const antwort = auftragSchema.safeParse(await frage(`${amGeraet}/checkout`, body));
      if (!antwort.success) throw new KarteUnklarError("SumUp hat den Auftrag angenommen, aber keine Kennung genannt.");
      const { client_transaction_id, checkout_id } = antwort.data.data;
      await merke([client_transaction_id, checkout_id].filter(Boolean).join(" "));
    },
    async stand({ kennung, betrag }): Promise<Kartenstand> {
      const [id = "", checkout] = kennung.split(" ");
      const t = await transaktion(id);
      if (t?.status === "SUCCESSFUL") {
        if (t.currency === "EUR" && apiBetragInCent(String(t.amount)) === betrag) return { stand: "bezahlt" };
        throw new KarteUnklarError(
          `SumUp meldet ${t.amount} ${t.currency} statt des Betrags an der Kasse. Gib dem Kunden das Geld am Gerät zurück und tippe auf „Nicht bezahlt“.`,
        );
      }
      if (t?.status === "FAILED" || t?.status === "CANCELLED") return { stand: "gescheitert", grund: "Die Karte wurde nicht belastet." };
      if (checkout && !t) {
        // Das Gerät hat nie angefangen, etwa weil es aus war oder die Zeit abgelaufen ist
        const auftrag = checkoutSchema.safeParse(await frage(`${amGeraet}/checkout/${encodeURIComponent(checkout)}`));
        if (auftrag.success && ["failed", "cancelled"].includes(auftrag.data.data.status))
          return { stand: "gescheitert", grund: "Das Gerät hat die Zahlung nicht begonnen." };
      }
      return { stand: "laeuft", hinweis: "" };
    },
    async brichAb() {
      await frage(`${amGeraet}/terminate`, {});
    },
  };
}
