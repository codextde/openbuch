import { type Cents, formatEuro, germanDay } from "@haben/core";
import { z } from "zod";
import type { ImportBatch, MovementKind } from "../importvertrag/types.ts";
import { type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Auszahlungen von Klarna mit ihren einzelnen Bewegungen, aus der Settlements API oder aus dem CSV-Bericht (klarna-csv.ts).
 * Vorzeichen, Arten und die Rechnung bis zum Auszahlungsbetrag stehen unter „Fields description“ und „Calculation of
 * settlement amount“: https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/
 * Felder der API: https://docs.klarna.com/api/settlements/
 *
 * Klarna führt kein Guthaben, über das man verfügt: Verfügbar ist das Geld mit der Auszahlung. Deshalb tragen alle Bewegungen
 * ihren Tag, wie bei SumUp und GoCardless.
 */

/** Eine Zeile des Berichts; Beträge ohne Vorzeichen, wie Klarna sie nennt */
export interface KlarnaZeile {
  art: string;
  einzelart: string;
  betrag: Cents;
  /** Umsatzsteuer auf eine Gebühr, die zusätzlich abgeht; null, wenn der Bericht die Spalte nicht hat */
  steuer: Cents | null;
  bestellung: string;
  /** Bestellnummer des Shops, sonst die kurze von Klarna */
  nummer: string;
  zeit: string;
}

export interface KlarnaAuszahlung {
  referenz: string;
  zeit: string;
  waehrung: string;
  /** NET, GROSS, GROSS_FEE oder DEBT_STATEMENT */
  abrechnung: string;
  auszahlung: Cents;
  steuer: Cents;
  steuerErstattung: Cents;
  einbehalten: Cents;
  freigegeben: Cents;
  /** Mit offenen Beträgen früherer Abrechnungen verrechnet */
  verrechnet: Cents;
  zeilen: KlarnaZeile[];
}

const ARTEN: Record<string, { kind: MovementKind; wort: string; plus: boolean }> = {
  SALE: { kind: "payment", wort: "Zahlung", plus: true },
  RETURN: { kind: "refund", wort: "Erstattung", plus: false },
  REVERSAL: { kind: "chargeback", wort: "Rückbelastung", plus: false },
  REVERSAL_MERCHANT_PROTECTION: { kind: "adjustment", wort: "Rückbelastung ersetzt", plus: true },
  FEE: { kind: "fee", wort: "Klarna", plus: false },
  FEE_REFUND: { kind: "fee", wort: "Klarna, erstattet", plus: true },
  TAX: { kind: "fee", wort: "Umsatzsteuer auf Gebühren", plus: false },
  COMMISSION: { kind: "adjustment", wort: "Provision", plus: true },
  CREDIT: { kind: "adjustment", wort: "Gutschrift von Klarna", plus: true },
  CHARGE: { kind: "adjustment", wort: "Belastung von Klarna", plus: false },
  CORRECTION: { kind: "adjustment", wort: "Korrektur", plus: true },
};
/** Klarna hält Geld zurück oder gibt es frei: Es bleibt im Guthaben, bewegt sich also nicht */
const NUR_EINBEHALTEN = ["HOLDBACK", "RELEASE"];
const GEBUEHREN = ["FEE", "FEE_REFUND", "TAX"];

const EINZELARTEN: Record<string, string> = {
  DISPUTE_FEE: "Reklamation",
  DISPUTE_FEE_REFUND: "Reklamation",
  CORRECTION_DISPUTE: "Reklamation gewonnen",
  PAYMENT_REMINDER: "Mahnung",
  FRAUD_POLICY_CHARGE: "Betrugsregeln",
  FRAUD_POLICY_CREDIT_NET: "Betrugsregeln",
  LIABILITY_TRANSFER: "Haftung übertragen",
  LATE_RETURN_FEE: "späte Erstattung",
  ADMIN_FEE: "Verwaltung",
  SERVICING_FEE: "Service",
};

/** Eine zurückgenommene Provision geht an Klarna („− commission“ in der Rechnung des Auszahlungsbetrags) */
const abgang = (z: KlarnaZeile) => !ARTEN[z.art]!.plus || (z.art === "COMMISSION" && z.einzelart.includes("RETURN"));
const mitVorzeichen = (z: KlarnaZeile) => (abgang(z) ? -1 : 1) * (z.betrag + (z.steuer ?? 0));
const summe = (zahlen: readonly number[]) => zahlen.reduce((s, n) => s + n, 0);

type Gelesen = { bewegungen: PspBewegung[]; hinweis: string | null } | { grund: string } | { ausgelassen: string };

/** Die Bewegungen einer Auszahlung, wenn sie genau den ausgezahlten Betrag ergeben; sonst der Grund, warum sie draußen bleibt */
export function klarnaAuszahlung(a: KlarnaAuszahlung): Gelesen {
  if (a.waehrung !== "EUR") return { grund: `Klarna-Auszahlung ${a.referenz} in ${a.waehrung}, OpenBuch übernimmt nur Euro.` };
  // Die Gebühren kommen hier als eigene Rechnung, und ein Kontostand der Schulden bewegt nichts
  if (a.abrechnung === "GROSS_FEE")
    return { ausgelassen: `Klarna-Abrechnung ${a.referenz} ist die Rechnung über die Gebühren. Lade die PDF als Beleg hoch, im Guthaben bewegt sich nichts.` };
  if (a.abrechnung === "DEBT_STATEMENT")
    return { ausgelassen: `Klarna-Abrechnung ${a.referenz} ist eine Aufstellung offener Beträge. Im Guthaben bewegt sich nichts.` };
  const unbekannt = a.zeilen.find((z) => !ARTEN[z.art] && !NUR_EINBEHALTEN.includes(z.art));
  if (unbekannt) return { grund: `Klarna-Auszahlung ${a.referenz} enthält die Art „${unbekannt.art}“, die OpenBuch nicht kennt.` };
  // GROSS: Die Gebühren berechnet Klarna getrennt, sie mindern die Auszahlung nicht
  const zeilen = a.zeilen.filter((z) => !NUR_EINBEHALTEN.includes(z.art) && !(a.abrechnung === "GROSS" && GEBUEHREN.includes(z.art)));
  const ohneSteuerspalte = a.abrechnung !== "GROSS" && zeilen.every((z) => z.steuer === null) && !zeilen.some((z) => z.art === "TAX");
  const steuer = ohneSteuerspalte ? a.steuerErstattung - a.steuer : 0;
  const feste = zeilen.filter((z) => z.art !== "CORRECTION");
  const korrekturen = summe(zeilen.filter((z) => z.art === "CORRECTION").map(mitVorzeichen));
  const ergibt = (korrektur: number) => {
    const betrag = summe(feste.map(mitVorzeichen)) + korrektur + steuer - a.einbehalten + a.freigegeben - a.verrechnet;
    // Reicht es nicht für die Abzüge, zahlt Klarna nichts aus und verrechnet den Rest mit der nächsten Abrechnung
    return betrag === a.auszahlung || (betrag < 0 && a.auszahlung === 0);
  };
  // Eine Korrektur geht laut Klarna in beide Richtungen, der Bericht nennt sie ohne Vorzeichen: Die Summe entscheidet
  const richtung = ergibt(korrekturen) ? 1 : korrekturen !== 0 && ergibt(-korrekturen) ? -1 : null;
  if (richtung === null)
    return { grund: `Die Bewegungen der Klarna-Auszahlung ${a.referenz} ergeben nicht den ausgezahlten Betrag von ${formatEuro(a.auszahlung)}.` };
  return { bewegungen: bewegungenAus(a, zeilen, steuer, richtung), hinweis: einbehaltHinweis(a) };
}

function einbehaltHinweis({ referenz, einbehalten, freigegeben }: KlarnaAuszahlung): string | null {
  if (einbehalten > 0) return `Klarna behält aus der Auszahlung ${referenz} ${formatEuro(einbehalten)} ein. Der Betrag bleibt im Guthaben stehen.`;
  return freigegeben > 0 ? `Klarna zahlt mit ${referenz} ${formatEuro(freigegeben)} aus, die vorher einbehalten waren.` : null;
}

function bewegungenAus(a: KlarnaAuszahlung, zeilen: readonly KlarnaZeile[], steuer: Cents, richtung: 1 | -1): PspBewegung[] {
  const tag = germanDay(new Date(a.zeit));
  const vorgang = (z: KlarnaZeile) => `${z.bestellung}|${z.zeit}`;
  const verkaeufe = new Set(zeilen.filter((z) => z.art === "SALE" && z.bestellung).map(vorgang));
  // Die Gebühren eines Verkaufs (fest und in Prozent, je mit Umsatzsteuer) stehen als eine Zeile an ihm
  const amVerkauf = (z: KlarnaZeile) => z.art === "FEE" && verkaeufe.has(vorgang(z));
  const vergeben = new Set<string>();
  const gezaehlt = new Map<string, number>();
  const einzeln = zeilen
    .filter((z) => !amVerkauf(z))
    .map((z): PspBewegung => {
      const { kind, wort } = ARTEN[z.art]!;
      const merkmal = [a.referenz, z.art, z.einzelart, z.bestellung, z.zeit, z.betrag].join("|");
      const nummer = (gezaehlt.get(merkmal) ?? 0) + 1;
      gezaehlt.set(merkmal, nummer);
      const erster = z.art === "SALE" && !vergeben.has(vorgang(z));
      if (z.art === "SALE") vergeben.add(vorgang(z));
      return {
        id: `klarna|${merkmal}${nummer > 1 ? `|${nummer}` : ""}`,
        kind,
        tag,
        zeit: a.zeit,
        betrag: mitVorzeichen(z) * (z.art === "CORRECTION" ? richtung : 1),
        gebuehr: erster ? summe(zeilen.filter((g) => amVerkauf(g) && vorgang(g) === vorgang(z)).map(mitVorzeichen)) : 0,
        text: [wort, EINZELARTEN[z.einzelart], z.nummer && `Bestellung ${z.nummer}`].filter(Boolean).join(" · "),
        referenzen: { eventCode: z.einzelart || z.art, ...(z.bestellung && { orderId: z.bestellung }), payoutId: a.referenz },
      };
    });
  const ganze = (art: string, kind: MovementKind, betrag: Cents, text: string): PspBewegung[] =>
    betrag === 0
      ? []
      : [{ id: `klarna|${a.referenz}|${art}`, kind, tag, zeit: a.zeit, betrag, gebuehr: 0, text, referenzen: { eventCode: art, payoutId: a.referenz } }];
  return [
    ...einzeln,
    ...ganze("STEUER", "fee", steuer, `Umsatzsteuer auf Gebühren · ${a.referenz}`),
    // Die Referenz steht auch im Kontoauszug der Bank
    ...ganze("AUSZAHLUNG", "payout", -Math.max(0, a.auszahlung), `Auszahlung · ${a.referenz}`),
  ];
}

/** Alle Auszahlungen eines Abrufs; was nicht aufgeht, bleibt ganz draußen und ist unter `unklar` zu sehen */
export function klarnaBewegungen(auszahlungen: readonly KlarnaAuszahlung[]): {
  bewegungen: PspBewegung[];
  unklar: ImportBatch["unsupported"];
  hinweise: string[];
} {
  const gelesen = auszahlungen.map((a) => ({ a, g: klarnaAuszahlung(a) }));
  return {
    bewegungen: gelesen.flatMap(({ g }) => ("bewegungen" in g ? g.bewegungen : [])),
    unklar: gelesen.flatMap(({ a, g }) =>
      "grund" in g ? [{ sourceEventId: `klarna|${a.referenz}`, bookingDate: germanDay(new Date(a.zeit)), reason: g.grund }] : [],
    ),
    hinweise: gelesen.flatMap(({ g }) => ("ausgelassen" in g ? [g.ausgelassen] : "hinweis" in g && g.hinweis ? [g.hinweis] : [])),
  };
}

const cent = z.number().int();
const summen = z.object({
  settlement_amount: cent,
  tax_amount: cent.nullish(),
  tax_refund_amount: cent.nullish(),
  holdback_amount: cent.nullish(),
  release_amount: cent.nullish(),
  repay_amount: cent.nullish(),
});
const seitenangabe = z.object({ next: z.string().nullish() });
const auszahlungSchema = z.object({
  totals: summen,
  payment_reference: z.string().min(1),
  payout_date: z.iso.datetime({ offset: true }),
  currency_code: z.string(),
  merchant_settlement_type: z.string(),
  merchant_id: z.string(),
});
const bewegungSchema = z.object({
  amount: cent,
  type: z.string(),
  detailed_type: z.string().nullish(),
  capture_date: z.iso.datetime({ offset: true }).nullish(),
  order_id: z.string().nullish(),
  short_order_id: z.string().nullish(),
  merchant_reference1: z.string().nullish(),
  merchant_reference2: z.string().nullish(),
  vat_amount: cent.nullish(),
});
const auszahlungen = z.object({ payouts: z.array(auszahlungSchema), pagination: seitenangabe });
const bewegungen = z.object({ transactions: z.array(bewegungSchema), pagination: seitenangabe });

/** „We recommend a size of at most 500“ */
const JE_SEITE = 500;
/** Schutz vor einer Liste ohne Ende */
const MAX_SEITEN = 2_000;

/** Zeitpunkt in einer Schreibweise: Datei und API nennen denselben mal mit, mal ohne Millisekunden */
export const klarnaZeit = (wert: string | null | undefined): string => (wert ? new Date(wert).toISOString() : "");

/**
 * `zugang` ist der API-Schlüssel, der so in der Kopfzeile steht („Authorization: Basic <API key>“,
 * https://docs.klarna.com/acquirer/klarna/get-started/integration-resilience/authentication/). Ältere Zugangsdaten haben einen
 * Benutzernamen; dann ist es ein übliches HTTP Basic mit beidem.
 */
export function klarnaClient({ zugang, benutzer, ...optionen }: PspOptionen & { benutzer?: string }) {
  const basic = benutzer ? Buffer.from(`${benutzer}:${zugang}`, "utf8").toString("base64") : zugang;
  const abfrage = pspAbfrage(
    { ...optionen, zugang: basic },
    {
      name: "Klarna",
      basis: "https://api.klarna.com",
      headers: { authorization: `Basic ${basic}` },
      grund: (a) =>
        z
          .object({ error_messages: z.array(z.string()) })
          .safeParse(a)
          .data?.error_messages.join(" "),
    },
  );
  /** Folgt `pagination.next`, aber nur mit dessen Parametern: Der Zugang geht nie an eine Adresse aus der Antwort */
  async function alleSeiten<S extends { pagination: { next?: string | null | undefined } }, T>(
    pfad: string,
    parameter: Record<string, string>,
    schema: z.ZodType<S>,
    liste: (seite: S) => T[],
  ): Promise<T[]> {
    const alle: T[] = [];
    // let: Parameter der nächsten Seite
    let suche = `?${new URLSearchParams({ ...parameter, size: String(JE_SEITE) })}`;
    for (const _ of Array.from({ length: MAX_SEITEN })) {
      const seite = await abfrage(`/settlements/v1${pfad}${suche}`, schema);
      alle.push(...liste(seite));
      const weiter = seite.pagination.next ? new URL(seite.pagination.next, "https://api.klarna.com").search : "";
      if (!weiter || weiter === suche || liste(seite).length === 0) return alle;
      suche = weiter;
    }
    return alle;
  }
  const liste = (dateFrom: string, dateTo: string) =>
    alleSeiten("/payouts", { start_date: `${dateFrom}T00:00:00Z`, end_date: `${dateTo}T23:59:59Z` }, auszahlungen, (s) => s.payouts);
  return {
    /** Auszahlungen ohne Bewegungen, um den Zugang zu prüfen */
    liste,
    async auszahlungen(dateFrom: string, dateTo: string): Promise<KlarnaAuszahlung[]> {
      const fertig: KlarnaAuszahlung[] = [];
      for (const p of await liste(dateFrom, dateTo)) {
        const zeilen = await alleSeiten("/transactions", { payment_reference: p.payment_reference }, bewegungen, (s) => s.transactions);
        fertig.push({
          referenz: p.payment_reference,
          zeit: klarnaZeit(p.payout_date),
          waehrung: p.currency_code,
          abrechnung: p.merchant_settlement_type,
          auszahlung: p.totals.settlement_amount,
          steuer: p.totals.tax_amount ?? 0,
          steuerErstattung: p.totals.tax_refund_amount ?? 0,
          einbehalten: p.totals.holdback_amount ?? 0,
          freigegeben: p.totals.release_amount ?? 0,
          verrechnet: p.totals.repay_amount ?? 0,
          zeilen: zeilen.map((t) => ({
            art: t.type,
            einzelart: t.detailed_type ?? "",
            betrag: t.amount,
            steuer: t.vat_amount ?? null,
            bestellung: t.order_id ?? "",
            nummer: t.merchant_reference1 || t.merchant_reference2 || t.short_order_id || "",
            zeit: klarnaZeit(t.capture_date),
          })),
        });
      }
      return fertig;
    },
  };
}
export type KlarnaClient = ReturnType<typeof klarnaClient>;
