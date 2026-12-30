import { germanDay } from "@haben/core";
import { z } from "zod";
import type { ImportBatch } from "../importvertrag/types.ts";
import { apiBetragInCent } from "../text.ts";
import { type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Auszahlungen von GoCardless mit ihren Posten (https://docs.gocardless.com/docs/api-reference/payout und payout-item): je
 * eingezogener Zahlung ein Posten, dazu Rückgaben, Erstattungen und Gebühren. Die Gebühr je Posten ist genauer als ein Cent
 * („to one decimal place“ in Cent); gerundet steht sie nur an der Auszahlung (`deducted_fees`) und kommt deshalb je
 * Auszahlung als eine Zeile. Posten gibt es nur für die letzten sechs Monate.
 */

const cursor = z.object({ cursors: z.object({ after: z.string().nullish() }) });
const auszahlung = z.object({
  id: z.string().min(1),
  amount: z.number().int(),
  deducted_fees: z.number().int(),
  currency: z.string(),
  created_at: z.iso.datetime({ offset: true }),
  payout_type: z.string(),
  reference: z.string().nullish(),
  status: z.string(),
});
const posten = z.object({
  amount: z.string(),
  type: z.string(),
  links: z.object({ payment: z.string().nullish(), refund: z.string().nullish() }).nullish(),
});
const zahlung = z.object({ payments: z.object({ description: z.string().nullish(), reference: z.string().nullish() }) });
export type GocardlessAuszahlung = z.infer<typeof auszahlung> & { posten: (z.infer<typeof posten> & { beschreibung?: string })[] };

export function gocardlessClient(optionen: PspOptionen) {
  const abfrage = pspAbfrage(optionen, {
    name: "GoCardless",
    basis: "https://api.gocardless.com",
    headers: { "gocardless-version": "2015-07-06" },
    grund: (a) => z.object({ error: z.object({ message: z.string() }) }).safeParse(a).data?.error.message,
  });
  async function alle<K extends string, T>(pfad: string, query: Record<string, string>, schluessel: K, schema: z.ZodType<T>): Promise<T[]> {
    const liste: T[] = [];
    // let: Stelle, an der die nächste Seite beginnt
    let after: string | null | undefined;
    do {
      const seite = z.object({ [schluessel]: z.array(schema), meta: cursor });
      const antwort = await abfrage(`${pfad}?${new URLSearchParams({ ...query, limit: "500", ...(after ? { after } : {}) })}`, seite);
      liste.push(...(antwort as unknown as Record<K, T[]>)[schluessel]);
      after = (antwort as unknown as { meta: z.infer<typeof cursor> }).meta.cursors.after;
    } while (after);
    return liste;
  }
  return {
    async glaeubiger(): Promise<string> {
      const [erster] = await alle("/creditors", {}, "creditors", z.object({ id: z.string().min(1) }));
      if (!erster) throw new Error("GoCardless nennt kein Konto.");
      return erster.id;
    },
    /** Auszahlungen, die seit `dateFrom` angelegt sind, mit ihren Posten und dem Text jeder Zahlung */
    async auszahlungen(dateFrom: string): Promise<GocardlessAuszahlung[]> {
      const liste = await alle("/payouts", { "created_at[gte]": `${dateFrom}T00:00:00.000Z` }, "payouts", auszahlung);
      const fertig: GocardlessAuszahlung[] = [];
      for (const p of liste) {
        const zeilen = p.status === "paid" ? await alle("/payout_items", { payout: p.id }, "payout_items", posten) : [];
        const mitText: GocardlessAuszahlung["posten"] = [];
        for (const z of zeilen) {
          const kennung = z.links?.payment;
          const { description, reference } = kennung ? (await abfrage(`/payments/${encodeURIComponent(kennung)}`, zahlung)).payments : {};
          mitText.push({ ...z, beschreibung: [description, reference].filter(Boolean).join(" · ") });
        }
        fertig.push({ ...p, posten: mitText });
      }
      return fertig;
    },
  };
}
export type GocardlessClient = ReturnType<typeof gocardlessClient>;

const ARTEN: Record<string, [PspBewegung["kind"], string]> = {
  payment_paid_out: ["payment", "Lastschrift"],
  payment_failed: ["chargeback", "Lastschrift geplatzt"],
  payment_charged_back: ["chargeback", "Lastschrift zurückgegeben"],
  payment_refunded: ["refund", "Erstattung"],
  refund: ["refund", "Erstattung"],
  refund_funds_returned: ["adjustment", "Erstattung zurück"],
};
const GEBUEHREN = new Set(["gocardless_fee", "app_fee", "revenue_share", "surcharge_fee"]);

/** Bewegungen einer Auszahlung; ein Satz, wenn sie sich nicht ganz einordnen lässt */
function lies(p: GocardlessAuszahlung, tag: string): PspBewegung[] | string {
  if (p.currency !== "EUR") return `GoCardless-Auszahlung in ${p.currency}, OpenBuch übernimmt nur Euro.`;
  if (p.payout_type !== "merchant") return "Auszahlungen an Partner von GoCardless übernimmt OpenBuch nicht.";
  const zeilen = p.posten.filter((z) => !GEBUEHREN.has(z.type));
  const fremd = zeilen.find((z) => !ARTEN[z.type]);
  if (fremd) return `GoCardless-Posten „${fremd.type}“ kennt OpenBuch nicht.`;
  // Beträge stehen als Text in Cent, etwa „4500.0“: als Hundertstel gelesen, bleibt ein Bruchteil sichtbar
  const cents = zeilen.map((z) => apiBetragInCent(z.amount)).map((c) => (c === null || c % 100 !== 0 ? null : c / 100));
  if (cents.includes(null) || cents.reduce<number>((s, c) => s + c!, 0) !== p.amount + p.deducted_fees)
    return "Die Posten der GoCardless-Auszahlung ergeben nicht ihren Betrag.";
  const verweis = { payoutId: p.id };
  return [
    ...zeilen.map((z, i): PspBewegung => {
      const [kind, wort] = ARTEN[z.type]!;
      const kennung = z.links?.refund ?? z.links?.payment ?? String(i);
      return {
        id: `${p.id}:${z.type}:${kennung}`,
        kind,
        tag,
        zeit: p.created_at,
        betrag: cents[i]!,
        gebuehr: 0,
        text: [wort, z.beschreibung, z.links?.payment].filter(Boolean).join(" · "),
        referenzen: { providerReference: kennung, eventCode: z.type, ...verweis },
      };
    }),
    ...(p.deducted_fees === 0
      ? []
      : [{ id: `${p.id}:gebuehr`, kind: "fee" as const, tag, betrag: -p.deducted_fees, gebuehr: 0, text: p.reference || p.id, referenzen: verweis }]),
    ...(p.amount === 0
      ? []
      : [{ id: p.id, kind: "payout" as const, tag, betrag: -p.amount, gebuehr: 0, text: `Auszahlung · ${p.reference || p.id}`, referenzen: verweis }]),
  ];
}

export function gocardlessBewegungen(
  auszahlungen: readonly GocardlessAuszahlung[],
  dateTo: string,
): { bewegungen: PspBewegung[]; unklar: ImportBatch["unsupported"] } {
  const bewegungen: PspBewegung[] = [];
  const unklar: ImportBatch["unsupported"] = [];
  for (const p of auszahlungen) {
    const tag = germanDay(new Date(p.created_at));
    if (tag > dateTo) continue;
    if (p.status !== "paid") {
      unklar.push({
        sourceEventId: p.id,
        bookingDate: tag,
        reason:
          p.status === "bounced"
            ? "Deine Bank hat eine Auszahlung von GoCardless zurückgewiesen. Prüf dort deine Bankverbindung; OpenBuch übernimmt sie, sobald GoCardless sie erneut geschickt hat."
            : "Diese GoCardless-Auszahlung ist noch nicht auf dem Weg. OpenBuch prüft sie beim nächsten Abruf.",
      });
      continue;
    }
    const gelesen = lies(p, tag);
    if (typeof gelesen === "string") unklar.push({ sourceEventId: p.id, bookingDate: tag, reason: gelesen });
    else bewegungen.push(...gelesen);
  }
  return { bewegungen, unklar };
}
