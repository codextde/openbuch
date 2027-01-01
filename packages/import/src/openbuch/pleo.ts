import { type Cents, germanDay } from "@haben/core";
import { z } from "zod";
import type { ImportBatch, MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import { ladeBelegdatei } from "./belegdatei.ts";
import { type KartenBetrag, type KartenFrage, kartenFrage, type Lesart, type Richtung, wirkung } from "./karten-lesart.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Ausgaben, Guthaben und Belege aus Pleo mit dem eigenen API-Schlüssel (https://developers.pleo.io): Accounting Entries API und Balance
 * API unter external.pleo.io, nicht die Schnittstelle unter openapi.pleo.io, die am 1.6.2027 endet. Der Schlüssel steht als Benutzername
 * in HTTP Basic, das Passwort bleibt leer.
 *
 * Welches Vorzeichen `totalBillValue` trägt, sagt die Dokumentation nicht. Deshalb liest OpenBuch die Beträge erst, wenn ein Mensch die
 * Richtung bestätigt hat (karten-lesart.ts).
 */

const geld = z.object({ currency: z.string(), minors: z.number().int() });
const buchung = z.object({
  id: z.string().min(1),
  family: z.string(),
  subFamily: z.string().nullish(),
  status: z.string(),
  settledAt: z.iso.datetime({ offset: true }).nullish(),
  performedAt: z.string().nullish(),
  note: z.string().nullish(),
  merchant: z.object({ name: z.string().nullish() }).nullish(),
  totalBillValue: geld.nullish(),
  transactionValue: geld.nullish(),
});
export type PleoBuchung = z.infer<typeof buchung>;

const beleg = z.object({
  id: z.string().min(1),
  accountingEntryId: z.string().min(1),
  createdAt: z.iso.datetime({ offset: true }),
  mimeType: z.string(),
  source: z.string(),
  url: z.string(),
});
export type PleoBeleg = z.infer<typeof beleg>;

/** Das Datenmodell nennt `hasNextPage` direkt, die Anleitung zum Blättern darin unter `pageInfo` */
const blatt = z.object({ hasNextPage: z.boolean().nullish(), endCursor: z.string().nullish() });
const seite = <T extends z.ZodType>(zeile: T) => z.object({ data: z.array(zeile), pagination: blatt.extend({ pageInfo: blatt.nullish() }) });
interface Seite<T> {
  data: T[];
  pagination: z.infer<typeof blatt> & { pageInfo?: z.infer<typeof blatt> | null };
}
const buchungsseite = seite(buchung);
const belegseite = seite(beleg);

const stand = z.object({ currency: z.string(), value: z.number().int() });
const guthaben = z.object({ data: z.object({ accounts: z.array(z.object({ isPrimary: z.boolean(), balance: z.object({ current: stand }) })) }) });
const installation = z.object({ resource: z.string() });

const JE_SEITE = 100;
/** Schutz vor einer Liste ohne Ende */
const MAX_SEITEN = 5000;

export function pleoClient(optionen: PspOptionen) {
  const abfrage = pspAbfrage(optionen, {
    name: "Pleo",
    basis: "https://external.pleo.io",
    headers: { authorization: `Basic ${btoa(`${optionen.zugang}:`)}` },
    grund: (a) => z.object({ error: z.object({ message: z.string() }) }).safeParse(a).data?.error.message,
  });
  /** Blättert durch eine Suche, bis `genug` erfüllt ist oder nichts mehr kommt */
  async function suche<T>(
    pfad: string,
    schema: z.ZodType<Seite<T>>,
    { query, filter, genug = () => false }: { query: Record<string, string>; filter: object; genug?: (liste: readonly T[]) => boolean },
  ): Promise<T[]> {
    const liste: T[] = [];
    // let: Stelle, nach der die nächste Seite beginnt
    let nach: string | null = null;
    for (const _ of Array.from({ length: MAX_SEITEN })) {
      const blaettern = new URLSearchParams({ ...query, ...(nach ? { after: nach } : {}) });
      const { data, pagination }: Seite<T> = await abfrage(`${pfad}?${blaettern}`, schema, filter);
      liste.push(...data);
      const { hasNextPage, endCursor } = pagination.pageInfo ?? pagination;
      if (!hasNextPage || genug(liste)) return liste;
      if (!endCursor || endCursor === nach) break;
      nach = endCursor;
    }
    throw new PspApiError("Pleo nennt kein Ende der Liste.", 0);
  }
  const buchungen = (firma: string, filter: object, limit: number, genug?: (liste: readonly PleoBuchung[]) => boolean) =>
    suche("/v1/accounting-entries:search", buchungsseite, {
      query: { company_id: firma, limit: String(limit), sorting_keys: "settledAt", sorting_order: "DESC" },
      filter: { includeDeleted: false, status: ["COMPLETED"], ...filter },
      genug,
    });
  return {
    /** Kennung der Firma, zu der der Schlüssel gehört */
    async firma(): Promise<string> {
      const { resource } = await abfrage("/v1/installations/me", installation);
      const id = /^urn:pleo:company:([0-9a-f-]{36})$/i.exec(resource)?.[1];
      if (!id) throw new PspApiError("Der Schlüssel gehört bei Pleo zu keiner einzelnen Firma.", 0);
      return id;
    },
    /** Guthaben des Hauptkontos */
    async guthaben(firma: string): Promise<{ currency: string; value: Cents }> {
      const { data } = await abfrage(`/v1/companies/${firma}/balance`, guthaben);
      const konto = data.accounts.find((a) => a.isPrimary);
      if (!konto) throw new PspApiError("Pleo nennt kein Hauptkonto.", 0);
      return konto.balance.current;
    },
    /** Abgeschlossene Buchungen ab dem Tag vor `von`: Der Tag bei Pleo ist einer in UTC */
    abgeschlossene: (firma: string, von: string) => buchungen(firma, { settledAtStart: new Date(Date.parse(von) - 86_400_000).toISOString() }, JE_SEITE),
    /** Die neuesten abgeschlossenen Buchungen, egal von wann */
    neueste: async (firma: string, anzahl: number) => (await buchungen(firma, {}, anzahl, () => true)).slice(0, anzahl),
    buchung: async (id: string) => (await abfrage(`/v1/accounting-entries/${encodeURIComponent(id)}`, z.object({ data: buchung }))).data,
    /** Belege, die seit `seit` hochgeladen wurden, die neuesten zuerst */
    async belege(firma: string, seit: string): Promise<PleoBeleg[]> {
      const alle = await suche("/v1/accounting-entries/receipts:search", belegseite, {
        query: { company_id: firma, limit: String(JE_SEITE), sorting_keys: "createdAt", sorting_order: "DESC" },
        filter: { includeDeleted: false },
        genug: (liste) => liste.length > 0 && Date.parse(liste.at(-1)!.createdAt) < Date.parse(seit),
      });
      return alle.filter((b) => Date.parse(b.createdAt) >= Date.parse(seit));
    },
    /**
     * Ein Beleg mit frischer Adresse, wie er hochgeladen wurde: Eine E-Rechnung bleibt so XML. Pleo antwortet mit einem Fehler, wenn es
     * diese Datei nicht mehr hat; dann gilt die, die Pleo selbst aufbewahrt.
     */
    async beleg({ accountingEntryId, id }: Pick<PleoBeleg, "accountingEntryId" | "id">): Promise<PleoBeleg> {
      const hole = (art: string) =>
        abfrage(
          `/v1/accounting-entries/${encodeURIComponent(accountingEntryId)}/receipts/${encodeURIComponent(id)}?file_type=${art}`,
          z.object({ data: beleg }),
        );
      try {
        return (await hole("SOURCE")).data;
      } catch (error) {
        if (!(error instanceof PspApiError) || [0, 401, 403, 429].includes(error.status)) throw error;
        return (await hole("ORIGINAL")).data;
      }
    },
    datei: (adresse: string, maxBytes: number) => ladeBelegdatei("Pleo", optionen, adresse, maxBytes),
  };
}
export type PleoClient = ReturnType<typeof pleoClient>;

interface Art {
  kind: MovementKind;
  text: string;
  richtung: Richtung;
  /** Kommt Geld unter derselben Art zurück, heißt es so */
  zurueck?: { kind: MovementKind; text: string };
}

const KAUF: Art = { kind: "payment", text: "Kartenzahlung", richtung: -1, zurueck: { kind: "refund", text: "Kartenzahlung, erstattet" } };
/** `null` als Unterart steht laut Datenmodell etwa an einer Rückbelastung; neue Unterarten soll man hinnehmen */
const KAUF_OHNE_UNTERART: Art = { ...KAUF, richtung: 0, zurueck: { kind: "chargeback", text: "Kartenzahlung, rückabgewickelt" } };

/**
 * Buchungen, die das Guthaben bewegen, nach `family/subFamily` mit der Richtung, die ihre Beschreibung im Datenmodell nennt. Steht dort
 * keine (BILL_INVOICE_PAYMENT_RECEIVED), bleibt sie offen.
 */
const ARTEN: Record<string, Art> = {
  "CARD_PURCHASE/ATM": { ...KAUF, text: "Bargeldabhebung" },
  "CARD_PURCHASE/IN_STORE": KAUF,
  "CARD_PURCHASE/ONLINE": KAUF,
  "CASHBACK/": { kind: "adjustment", text: "Cashback von Pleo", richtung: 1 },
  "PLEO_INVOICE/PLEO_INVOICE": { kind: "payment", text: "Rechnung von Pleo", richtung: -1 },
  "PLEO_INVOICE/PLEO_INVOICE_REFUND": { kind: "refund", text: "Rechnung von Pleo, erstattet", richtung: 1 },
  "OVERDRAFT/FEE": { kind: "fee", text: "Überziehungsrahmen", richtung: -1 },
  "OVERDRAFT/INTEREST": { kind: "payment", text: "Zinsen für Überziehung", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE": { kind: "payment", text: "Auslagen erstattet", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE_REFUND": { kind: "refund", text: "Erstattete Auslagen zurückbekommen", richtung: 1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_COMPANY": { kind: "payment", text: "Rückzahlung an die Firma", richtung: 1 },
  "BILL_INVOICE_PAYMENT/": { kind: "payment", text: "Rechnung bezahlt", richtung: -1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RETURNED": { kind: "refund", text: "Rechnungszahlung zurückgekommen", richtung: 1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RECEIVED": { kind: "payment", text: "Rechnungszahlung", richtung: 0 },
  "WALLET/LOAD": { kind: "adjustment", text: "Aufladung vom Bankkonto", richtung: 1 },
  "WALLET/UNLOAD": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "WALLET/WITHDRAWAL": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "BALANCE_AMENDMENT/LOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: 1 },
  "BALANCE_AMENDMENT/UNLOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: -1 },
};

/** Ansprüche und Eingangsrechnungen: Bewegt wird das Guthaben erst mit ihrer Zahlung, die als eigene Buchung kommt */
const OHNE_GUTHABEN = ["BILL_INVOICE", "CREDIT_NOTE", "MILEAGE", "OUT_OF_POCKET", "PER_DIEM"];

/** Gehört die Buchung zum Guthaben, steht sie also als Umsatz im Konto? */
export const pleoImGuthaben = ({ family, status }: Pick<PleoBuchung, "family" | "status">) =>
  !OHNE_GUTHABEN.includes(family) && status !== "COMPLETED_EXTERNALLY";

export const pleoTag = ({ settledAt }: Pick<PleoBuchung, "settledAt">) => (settledAt ? germanDay(new Date(settledAt)) : null);

const schluessel = (b: PleoBuchung) => `${b.family}/${b.subFamily ?? ""}`;
const artVon = (b: PleoBuchung): Art | undefined => ARTEN[schluessel(b)] ?? (b.family === "CARD_PURCHASE" ? KAUF_OHNE_UNTERART : undefined);

/** Betrag in einer anderen Währung als Euro, in deren kleinster Einheit */
function original({ transactionValue: w }: PleoBuchung): string {
  if (!w || w.currency === "EUR" || !/^[A-Z]{3}$/.test(w.currency)) return "";
  const format = new Intl.NumberFormat("de-DE", { style: "currency", currency: w.currency, currencyDisplay: "code" });
  return format.format(Math.abs(w.minors) / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

interface Gelesen {
  buchung: PleoBuchung;
  tag: string;
  art: Art;
  karte: KartenBetrag;
}

/** Buchungen des Guthabens mit lesbarem Betrag, dazu der Grund bei denen, die OpenBuch nicht einordnen kann */
function einordnen(buchungen: readonly PleoBuchung[]) {
  const gelesen: Gelesen[] = [];
  const unklar: ImportBatch["unsupported"] = [];
  for (const b of buchungen.filter(pleoImGuthaben)) {
    const [tag, art, wert] = [pleoTag(b), artVon(b), b.totalBillValue ?? b.transactionValue];
    if (wert?.minors === 0) continue;
    const grund = !art
      ? `Pleo nennt die Art „${schluessel(b).replace(/\/$/, "").slice(0, 80)}“, die OpenBuch nicht kennt.`
      : !tag
        ? "Pleo nennt für eine abgeschlossene Buchung keinen Tag."
        : wert?.currency !== "EUR"
          ? `Pleo nennt für eine Buchung keinen Betrag in Euro${wert ? ` (${wert.currency.slice(0, 10)})` : ""}.`
          : null;
    if (grund) unklar.push({ sourceEventId: b.id, ...(tag ? { bookingDate: tag } : {}), reason: grund });
    else gelesen.push({ buchung: b, tag: tag!, art: art!, karte: { betrag: wert!.minors, richtung: art!.richtung, umkehrbar: Boolean(art!.zurueck) } });
  }
  return { gelesen, unklar };
}

/** Was die Beträge samt Art der Buchung über die Richtung sagen */
export const pleoBetraege = (buchungen: readonly PleoBuchung[]): KartenBetrag[] => einordnen(buchungen).gelesen.map((g) => g.karte);

const benannt = ({ art }: Gelesen, betrag: Cents) => (betrag > 0 && art.zurueck ? art.zurueck : art);
const beschriftung = (g: Gelesen, betrag: Cents) =>
  normalizeText([benannt(g, betrag).text, (g.buchung.note ?? "").slice(0, 300), original(g.buchung)].filter(Boolean).join(" · "));
const haendler = ({ buchung: b }: Gelesen) => normalizeText(b.merchant?.name ?? "").slice(0, 200);

const bewegung = (g: Gelesen, betrag: Cents): PspBewegung => ({
  id: g.buchung.id,
  kind: benannt(g, betrag).kind,
  tag: g.tag,
  zeit: g.buchung.settledAt!,
  betrag,
  gebuehr: 0,
  text: beschriftung(g, betrag),
  ...(haendler(g) ? { name: haendler(g) } : {}),
  referenzen: { providerReference: g.buchung.id, eventCode: schluessel(g.buchung) },
});

/** Umsätze in der bestätigten Lesart; was ihr widerspricht, bleibt sichtbar draußen. `summe` bewegt das Guthaben bei Pleo bis zum Abruf */
export function pleoBewegungen(
  buchungen: readonly PleoBuchung[],
  lesart: Lesart,
  { von, bis }: { von: string; bis: string },
): { bewegungen: PspBewegung[]; unklar: ImportBatch["unsupported"]; summe: Cents } {
  const { gelesen, unklar } = einordnen(buchungen);
  const alle = gelesen
    .filter((g) => g.tag >= von)
    .flatMap((g) => {
      const betrag = wirkung(g.karte, lesart);
      if (betrag !== null) return bewegung(g, betrag);
      unklar.push({ sourceEventId: g.buchung.id, bookingDate: g.tag, reason: `Bei „${g.art.text}“ passt das Vorzeichen nicht zur bestätigten Richtung.` });
      return [];
    });
  return {
    bewegungen: alle.filter((b) => b.tag <= bis),
    unklar: unklar.filter((u) => !u.bookingDate || (u.bookingDate >= von && u.bookingDate <= bis)),
    summe: alle.reduce((s, b) => s + b.betrag, 0),
  };
}

/** Rückfrage mit den neuesten Buchungen; null, wenn es noch keine gibt */
export const pleoFrage = (buchungen: readonly PleoBuchung[], anlass = ""): KartenFrage | null =>
  kartenFrage(einordnen(buchungen).gelesen, (g, betrag) => ({ tag: g.tag, name: haendler(g), text: beschriftung(g, betrag), betrag }), anlass);
