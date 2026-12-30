import { addDays, daysBetween } from "@haben/core";
import { z } from "zod";
import type { ImportBatch } from "../importvertrag/types.ts";
import { apiBetragInCent } from "../text.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Auszahlungen von SumUp (https://developer.sumup.com/api/payouts/list): je Kartenzahlung eine Zeile mit dem ausgezahlten Betrag
 * und der Gebühr, dazu Abzüge für Erstattungen und Rückbelastungen. Erst hier steht die Gebühr, die Liste der Verkäufe nennt
 * sie nicht. Alles trägt deshalb den Tag der Auszahlung, und das Konto steht nach jeder wieder auf null.
 */

const zeile = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  type: z.string(),
  amount: z.number(),
  fee: z.number(),
  date: z.iso.date(),
  currency: z.string(),
  status: z.string(),
  reference: z.string(),
  transaction_code: z.string(),
});
export type SumupZeile = z.infer<typeof zeile>;

/** Mehr Zeilen gibt SumUp auf eine Abfrage nicht heraus, und es sagt nicht, dass welche fehlen */
const HOECHSTENS = 9999;

export function sumupClient(optionen: PspOptionen & { haendler: string }) {
  const abfrage = pspAbfrage(optionen, {
    name: "SumUp",
    basis: "https://api.sumup.com",
    grund: (a) => {
      const e = z.object({ message: z.string().optional(), detail: z.string().optional(), title: z.string().optional() }).safeParse(a).data;
      return e?.detail ?? e?.message ?? e?.title;
    },
  });
  /** Eine volle Antwort kann abgeschnitten sein: Dann gilt sie nicht, und beide Hälften des Zeitraums werden einzeln gefragt */
  const auszahlungen = async (von: string, bis: string): Promise<SumupZeile[]> => {
    const query = new URLSearchParams({ start_date: von, end_date: bis, format: "json", limit: String(HOECHSTENS), order: "asc" });
    const zeilen = await abfrage(`/v1.0/merchants/${encodeURIComponent(optionen.haendler)}/payouts?${query}`, z.array(zeile));
    if (zeilen.length < HOECHSTENS) return zeilen;
    const tage = daysBetween(von, bis);
    if (tage < 1)
      throw new PspApiError(
        `SumUp nennt für den ${von.split("-").reverse().join(".")} mehr Zeilen, als es auf einmal herausgibt. OpenBuch hat nichts übernommen.`,
        0,
      );
    const mitte = addDays(von, Math.floor(tage / 2));
    return [...(await auszahlungen(von, mitte)), ...(await auszahlungen(addDays(mitte, 1), bis))];
  };
  return { auszahlungen };
}
export type SumupClient = ReturnType<typeof sumupClient>;

const ABZUEGE: Record<string, [PspBewegung["kind"], string]> = {
  CHARGE_BACK_DEDUCTION: ["chargeback", "Rückbelastung"],
  REFUND_DEDUCTION: ["refund", "Erstattung"],
  DD_RETURN_DEDUCTION: ["chargeback", "Lastschrift zurückgegeben"],
  BALANCE_DEDUCTION: ["adjustment", "Verrechnung mit offenem Saldo"],
};

/** Eine JSON-Zahl wie 132.45 als Cent, über ihren Text statt über eine Gleitkommarechnung */
const cent = (zahl: number) => apiBetragInCent(String(zahl));

function lies(z: SumupZeile): PspBewegung | string {
  const [betrag, gebuehr] = [cent(z.amount), cent(z.fee)];
  if (z.currency !== "EUR") return `SumUp-Zeile in ${z.currency}, OpenBuch übernimmt nur Euro.`;
  if (z.status !== "SUCCESSFUL") return "Die Auszahlung von SumUp ist nicht angekommen.";
  if (betrag === null || gebuehr === null) return "Betrag oder Gebühr der SumUp-Zeile ist nicht lesbar.";
  const basis = { id: z.id, tag: z.date, referenzen: { providerReference: z.transaction_code || z.id, eventCode: z.type, payoutId: z.reference } };
  if (z.type === "PAYOUT") {
    if (betrag < 0 || gebuehr < 0) return "SumUp nennt für eine Zahlung einen negativen Betrag.";
    return { ...basis, kind: "payment", betrag: betrag + gebuehr, gebuehr: gebuehr === 0 ? 0 : -gebuehr, text: `Kartenzahlung · ${z.transaction_code}` };
  }
  const abzug = ABZUEGE[z.type];
  if (!abzug) return `SumUp-Zeile „${z.type}“ kennt OpenBuch nicht.`;
  // Ein Abzug mindert die Auszahlung, gleich mit welchem Vorzeichen SumUp ihn schreibt; eine Gebühr daran ist nicht beschrieben
  if (gebuehr !== 0) return "SumUp nennt zu einem Abzug eine Gebühr. Trag ihn von Hand ein.";
  return { ...basis, kind: abzug[0], betrag: -Math.abs(betrag), gebuehr: 0, text: `${abzug[1]} · ${z.transaction_code}` };
}

/** Bewegungen je Auszahlung und die Auszahlung selbst; enthält eine etwas Unklares, bleibt sie ganz offen, statt mit falscher Summe zu erscheinen */
export function sumupBewegungen(zeilen: readonly SumupZeile[]): { bewegungen: PspBewegung[]; unklar: ImportBatch["unsupported"] } {
  const bewegungen: PspBewegung[] = [];
  const unklar: ImportBatch["unsupported"] = [];
  const gruppen = new Map<string, SumupZeile[]>();
  for (const z of zeilen) {
    const schluessel = `${z.date} ${z.reference}`;
    gruppen.set(schluessel, [...(gruppen.get(schluessel) ?? []), z]);
  }
  for (const [schluessel, gruppe] of gruppen) {
    const gelesen = gruppe.map((z) => ({ z, b: lies(z) }));
    const fehler = gelesen.filter((g): g is { z: SumupZeile; b: string } => typeof g.b === "string");
    if (fehler.length > 0) {
      for (const { z, b } of fehler)
        unklar.push({ sourceEventId: z.id, bookingDate: z.date, reason: b, ...(z.status === "FAILED" ? { final: true as const } : {}) });
      if (fehler.some(({ z }) => z.status !== "FAILED")) {
        const reason = `Die Auszahlung ${gruppe[0]!.reference} enthält eine Zeile, die OpenBuch nicht einordnet.`;
        unklar.push({ sourceEventId: `auszahlung:${schluessel}`, bookingDate: gruppe[0]!.date, reason });
        continue;
      }
    }
    const gut = gelesen.flatMap(({ b }) => (typeof b === "string" ? [] : [b]));
    const summe = gut.reduce((s, b) => s + b.betrag + b.gebuehr, 0);
    bewegungen.push(...gut);
    if (summe > 0) {
      const { date: tag, reference } = gruppe[0]!;
      const referenzen = { providerReference: reference, eventCode: "PAYOUT", payoutId: reference };
      bewegungen.push({ id: `auszahlung:${schluessel}`, kind: "payout", tag, betrag: -summe, gebuehr: 0, text: `Auszahlung · ${reference}`, referenzen });
    }
  }
  return { bewegungen, unklar };
}
