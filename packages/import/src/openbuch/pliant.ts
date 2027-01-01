import { type Cents, formatEuro } from "@haben/core";
import { z } from "zod";
import { fetchWithTimeout, noAnswerText, REQUEST_TIMEOUT_MS } from "../fetch-timeout.ts";
import type { ImportBatch, MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import { fremdbetrag, type KartenBetrag, type KartenFrage, kartenFrage, type Lesart, type Richtung, wirkung } from "./karten-lesart.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Umsätze und Guthaben aus Pliant mit dem eigenen API-Zugang (https://customer-api.getpliant.com, Customer API 2.1.0). Mit Client-ID und
 * Secret holt OpenBuch ein Token, das einen Tag gilt.
 *
 * Nach jeder Buchung nennt Pliant das Guthaben. Die Anleitung legt fest, wie es läuft: Eine Aufladung erhöht es, ein Kauf senkt es. Der
 * Unterschied zur Buchung davor belegt deshalb Betrag und Richtung; die Art der Buchung ist die zweite Probe. Erst wo beides nicht
 * zusammenpasst, fragt OpenBuch nach (karten-lesart.ts).
 */

const TOKEN_URL = "https://infinnityprodinternal.eu.auth0.com/oauth/token";
const TAG_MS = 86_400_000;
const JE_SEITE = 500;
/** So viele Umsätze je Anfrage nach Händlern */
const JE_DETAILS = 100;
/** So weit schaut die Probe vor den ersten Tag zurück */
const DAVOR = 100;
/** Schutz vor einer Liste ohne Ende */
const MAX_SEITEN = 5000;

const geld = z.object({ value: z.number().int(), currency: z.string() });
const kartenkonto = z.object({
  id: z.string().min(1),
  name: z.string(),
  status: z.string(),
  currency: z.string(),
  defaultAccount: z.boolean().nullish(),
  supersededBy: z.string().nullish(),
  supersedes: z.string().nullish(),
});
export type PliantKonto = z.infer<typeof kartenkonto> & { organizationId: string };

const eintrag = z.object({
  accountEntryId: z.string().min(1),
  type: z.string(),
  index: z.number().int(),
  bookingDate: z.iso.date(),
  amount: geld,
  balanceAfter: geld.nullish(),
  transactionType: z.string().nullish(),
  transactionId: z.string().nullish(),
  billPaymentType: z.string().nullish(),
  fxFee: z.object({ fxFeeAmount: geld.nullish() }).nullish(),
});
type Eintrag = z.infer<typeof eintrag>;

const umsatz = z.object({
  transactionId: z.string().min(1),
  comment: z.string().nullish(),
  /** Der ursprüngliche Kauf bei Erstattung, Rückabwicklung und Nachbelastung */
  linkedTransactionId: z.string().nullish(),
  transactionAmount: geld.nullish(),
  merchantData: z.object({ displayName: z.string().nullish() }).nullish(),
  merchantRawData: z.object({ merchantLegalName: z.string().nullish(), merchantNameOther: z.string().nullish() }).nullish(),
});
type Umsatz = z.infer<typeof umsatz>;

/** `vorher`: Guthaben vor der Buchung, null, wenn Pliant es nicht nennt */
export type PliantBuchung = Eintrag & { vorher: Cents | null; umsatz?: Umsatz };

interface Seite<T> {
  data: T[];
  hasNextPage?: boolean | null;
}
const seite = <T extends z.ZodType>(zeile: T) => z.object({ data: z.array(zeile), hasNextPage: z.boolean().nullish() });
const organisationen = seite(z.object({ organizationId: z.string().min(1) }));
const kontenliste = z.object({ data: z.array(kartenkonto) });
const eintragsseite = seite(eintrag);
const umsatzseite = seite(umsatz);

const tokenAntwort = z.object({ access_token: z.string().min(1), expires_in: z.number() });
const tokenFehler = z.object({ error: z.string().nullish(), error_description: z.string().nullish() });
const apiFehler = z.object({ message: z.string().nullish(), errorCode: z.string().nullish() });

export interface PliantZugang {
  clientId: string;
  clientSecret: string;
}
type Optionen = Omit<PspOptionen, "zugang"> & { zugang: PliantZugang; tokenUrl?: string };

/** Pliant gibt je Stunde und Tag nur wenige Token aus: Alle Abrufe dieses Prozesses teilen sich eines, bis es abläuft */
const TOKEN = new Map<string, { wert: string; bis: number }>();
const TOKEN_RESERVE_MS = 300_000;

async function neuesToken({ zugang, tokenUrl = TOKEN_URL, fetch: eigenes, timeoutMs = REQUEST_TIMEOUT_MS }: Optionen): Promise<{ wert: string; bis: number }> {
  const { clientId, clientSecret } = zugang;
  const body = { client_id: clientId, client_secret: clientSecret, audience: "api.getpliant.com/api/integration", grant_type: "client_credentials" };
  const kopf = { "content-type": "application/json", accept: "application/json" };
  const antwort = await fetchWithTimeout(
    eigenes ?? globalThis.fetch.bind(globalThis),
    tokenUrl,
    // Keine Weiterleitung: Sie nähme das Secret mit
    { method: "POST", headers: kopf, body: JSON.stringify(body), redirect: "error" },
    timeoutMs,
  ).catch((cause: unknown) => {
    throw new PspApiError(noAnswerText("Pliant", cause), 0);
  });
  const inhalt: unknown = await antwort.json().catch(() => null);
  if (!antwort.ok) {
    const { error, error_description } = tokenFehler.safeParse(inhalt).data ?? {};
    const grund = (error_description ?? error ?? "").replaceAll(clientSecret, "…").slice(0, 300);
    const vorne = antwort.status === 429 ? "Zu viele Anmeldungen" : antwort.status >= 500 ? `HTTP ${antwort.status}` : "Anmeldung abgelehnt";
    throw new PspApiError(grund ? `${vorne}: ${grund}` : vorne, antwort.status);
  }
  const gelesen = tokenAntwort.safeParse(inhalt);
  if (!gelesen.success) throw new PspApiError("Pliant antwortet anders als erwartet.", antwort.status);
  return { wert: gelesen.data.access_token, bis: Date.now() + gelesen.data.expires_in * 1000 - TOKEN_RESERVE_MS };
}

/** Alle Seiten nacheinander; die erste trägt laut Referenz die Nummer 0 */
async function alleSeiten<T>(hole: (nummer: number) => Promise<Seite<T>>): Promise<T[]> {
  const liste: T[] = [];
  for (const nummer of Array.from({ length: MAX_SEITEN }, (_, i) => i)) {
    const { data, hasNextPage } = await hole(nummer);
    liste.push(...data);
    if (!hasNextPage) return liste;
    if (data.length === 0) break;
  }
  throw new PspApiError("Pliant nennt kein Ende der Liste.", 0);
}

/** Nach der laufenden Nummer des Kontos und jede Buchung einmal, auch wenn sie beim Blättern auf zwei Seiten stand */
const gereiht = (liste: readonly Eintrag[]) => [...new Map(liste.map((e) => [e.accountEntryId, e])).values()].toSorted((a, b) => a.index - b.index);

const euroStand = (e: Eintrag | undefined): Cents | null => (e?.balanceAfter?.currency === "EUR" ? e.balanceAfter.value : null);

export function pliantClient(optionen: Optionen) {
  const { zugang, tokenUrl = TOKEN_URL, ...rest } = optionen;
  const merkname = [tokenUrl, zugang.clientId, zugang.clientSecret].join("\n");
  async function token(): Promise<string> {
    const bekannt = TOKEN.get(merkname);
    if (bekannt && bekannt.bis > Date.now()) return bekannt.wert;
    const frisch = await neuesToken(optionen);
    TOKEN.set(merkname, frisch);
    return frisch.wert;
  }
  async function abfrage<T>(pfad: string, schema: z.ZodType<T>, suche?: object): Promise<T> {
    const hole = async () =>
      pspAbfrage(
        { ...rest, zugang: await token() },
        {
          name: "Pliant",
          basis: "https://partner-api.getpliant.com/api",
          headers: { "pliant-api-version": "2.1.0" },
          grund: (a) => {
            const { message, errorCode } = apiFehler.safeParse(a).data ?? {};
            return [errorCode, message].filter(Boolean).join(", ") || undefined;
          },
        },
      )(pfad, schema, suche);
    const bekannt = TOKEN.has(merkname);
    try {
      return await hole();
    } catch (error) {
      // Ein gemerktes Token kann Pliant vor seiner Zeit zurückziehen
      if (!bekannt || !(error instanceof PspApiError) || error.status !== 401) throw error;
      TOKEN.delete(merkname);
      return hole();
    }
  }
  const eintraege = ({ organizationId, id }: PliantKonto, filter: Record<string, string>) =>
    abfrage(`/account-entries?${new URLSearchParams({ organizationId, cardAccountId: id, sortBy: "index", ...filter })}`, eintragsseite);

  /** Umsätze zu den Buchungen: Händler, Notiz und Betrag in der Währung des Kaufs */
  async function umsaetze(ids: readonly string[]): Promise<Map<string, Umsatz>> {
    const eindeutig = [...new Set(ids)];
    const gefunden = new Map<string, Umsatz>();
    for (const ab of Array.from({ length: Math.ceil(eindeutig.length / JE_DETAILS) }, (_, i) => i * JE_DETAILS)) {
      const transactionIds = eindeutig.slice(ab, ab + JE_DETAILS);
      const liste = await alleSeiten((page) => abfrage("/transactions/details", umsatzseite, { transactionIds, pagination: { page, limit: JE_DETAILS } }));
      for (const u of liste) gefunden.set(u.transactionId, u);
    }
    return gefunden;
  }

  /** Buchungen eines Kontos ab `von` in ihrer Reihenfolge, dazu der Stand nach der letzten; `anfang` stand vor der ersten überhaupt darauf */
  async function einKonto(konto: PliantKonto, von: string, anfang: Cents | null) {
    // Ein Tag Abstand: Nach welcher Uhr Pliant den Buchungstag mit diesen Zeiten vergleicht, sagt die Referenz nicht
    const grenze = Date.parse(von) - TAG_MS;
    const davor = await eintraege(konto, { toDate: new Date(grenze - 1).toISOString(), sortDirection: "DESC", limit: String(DAVOR), page: "0" });
    const ab = { fromDate: new Date(grenze).toISOString(), sortDirection: "ASC", limit: String(JE_SEITE) };
    const neue = await alleSeiten((page) => eintraege(konto, { ...ab, page: String(page) }));
    const reihe = gereiht([...davor.data, ...neue]);
    const buchungen = reihe.map((e, i) => ({ ...e, vorher: i > 0 ? euroStand(reihe[i - 1]) : davor.hasNextPage ? null : anfang }));
    return { buchungen: buchungen.filter((b) => b.bookingDate >= von), stand: reihe.length > 0 ? euroStand(reihe.at(-1)) : anfang };
  }

  return {
    /** Kartenkonten aller Organisationen, für die der Zugang gilt */
    async kartenkonten(): Promise<PliantKonto[]> {
      const firmen = await alleSeiten((page) => abfrage(`/organizations?${new URLSearchParams({ limit: String(DAVOR), page: String(page) })}`, organisationen));
      const konten: PliantKonto[] = [];
      for (const organizationId of new Set(firmen.map((f) => f.organizationId))) {
        const { data } = await abfrage(`/card-accounts?${new URLSearchParams({ organizationId })}`, kontenliste);
        konten.push(...data.map((k) => ({ ...k, organizationId })));
      }
      return konten;
    },
    /** Buchungen eines Kontos und seiner Vorgänger ab `von`, dazu das gebuchte Guthaben jetzt; null, wenn Pliant es nicht nennt */
    async buchungen(kette: readonly PliantKonto[], von: string): Promise<{ buchungen: PliantBuchung[]; guthaben: Cents | null }> {
      const alle: PliantBuchung[] = [];
      // let: Stand nach der letzten Buchung; ein neues Konto fängt laut Anleitung bei 0 an, ein Nachfolger beim Stand des alten
      let guthaben: Cents | null = 0;
      for (const konto of kette) {
        const { buchungen, stand } = await einKonto(konto, von, guthaben);
        alle.push(...buchungen);
        guthaben = stand;
      }
      const details = await umsaetze(alle.flatMap((b) => b.transactionId ?? []));
      return { guthaben, buchungen: alle.map((b) => ({ ...b, umsatz: b.transactionId ? details.get(b.transactionId) : undefined })) };
    },
    /** Liest eine Buchung mit ihrem Händler, um beide Rechte des Zugangs zu prüfen */
    async probe(konto: PliantKonto): Promise<void> {
      const { data } = await eintraege(konto, { sortDirection: "DESC", limit: String(DAVOR), page: "0" });
      await umsaetze(data.flatMap((e) => e.transactionId ?? []).slice(0, 1));
    },
  };
}
export type PliantClient = ReturnType<typeof pliantClient>;

/** Das Konto mit allen, die es abgelöst hat, und allen, die es ablösen: Pliant lässt frühere Buchungen am alten stehen. Das älteste zuerst */
export function pliantKette(konten: readonly PliantKonto[], id: string): PliantKonto[] {
  const finde = (gesucht: string | null | undefined) => konten.find((k) => k.id === gesucht);
  const folge = (start: PliantKonto | undefined, naechstes: (k: PliantKonto) => string | null | undefined): PliantKonto[] =>
    konten.reduce<PliantKonto[]>(
      (kette) => {
        const weiter = kette.length > 0 ? finde(naechstes(kette.at(-1)!)) : undefined;
        return weiter && !kette.includes(weiter) ? [...kette, weiter] : kette;
      },
      start ? [start] : [],
    );
  return folge(folge(finde(id), (k) => k.supersedes).at(-1), (k) => k.supersededBy);
}

interface Art {
  kind: MovementKind;
  text: string;
  richtung: Richtung;
}

/**
 * Buchungen nach `type/transactionType` und `type/billPaymentType`, mit der Richtung aus der Beschreibung der Art. 0 steht, wo sie keine
 * nennt: Eine Nachbelastung darf beides sein, und zu Überweisungen und Umbuchungen gehören zwei Seiten.
 */
const ARTEN: Record<string, Art> = {
  "TRANSACTION/PURCHASE": { kind: "payment", text: "Kartenzahlung", richtung: -1 },
  "TRANSACTION/CASH_WITHDRAWAL": { kind: "payment", text: "Bargeldabhebung", richtung: -1 },
  "TRANSACTION/STATUS_INQUIRY": { kind: "payment", text: "Kartenprüfung", richtung: -1 },
  "TRANSACTION/REFUND": { kind: "refund", text: "Kartenzahlung, erstattet", richtung: 1 },
  "TRANSACTION/CHARGEBACK": { kind: "chargeback", text: "Kartenzahlung, rückabgewickelt", richtung: 1 },
  "TRANSACTION/RECHARGE": { kind: "payment", text: "Nachbelastung nach einer Rückabwicklung", richtung: 0 },
  "BILL_PAYMENT/BILL": { kind: "adjustment", text: "Abrechnung vom Bankkonto bezahlt", richtung: 1 },
  "BILL_PAYMENT/TOPUP": { kind: "adjustment", text: "Aufladung vom Bankkonto", richtung: 1 },
  "BILL_PAYMENT/PAY_IN": { kind: "payment", text: "Zahlungseingang", richtung: 1 },
  "BILL_PAYMENT/PAYOUT": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "BILL_PAYMENT/BILL_PAYMENT_REVERSAL": { kind: "adjustment", text: "Zahlung der Abrechnung zurückgegeben", richtung: -1 },
  "BILL_PAYMENT/DIRECT_DEBIT_REVERSAL": { kind: "fee", text: "Zurückgegebene Lastschrift", richtung: -1 },
  "BILL_PAYMENT/INTERNAL_TRANSFER": { kind: "adjustment", text: "Umbuchung zwischen Kartenkonten", richtung: 0 },
  "BILL_PAYMENT/INTERNAL_TRANSFER_REVERSAL": { kind: "adjustment", text: "Umbuchung zwischen Kartenkonten, zurückgenommen", richtung: 0 },
  "BILL_PAYMENT/OTHER": { kind: "adjustment", text: "Sonstige Zahlung", richtung: 0 },
  "CARD_ACCOUNT_LOAD/": { kind: "adjustment", text: "Aufladung des Kartenkontos", richtung: 1 },
  "REIMBURSEMENT/": { kind: "payment", text: "Auslagen erstattet", richtung: 0 },
  "EXTERNAL_TRANSFER/": { kind: "payment", text: "Überweisung", richtung: 0 },
  "OTHER/": { kind: "adjustment", text: "Sonstige Buchung", richtung: 0 },
};

const schluessel = (b: Eintrag) => `${b.type}/${b.transactionType ?? b.billPaymentType ?? ""}`;

interface Gelesen {
  buchung: PliantBuchung;
  art: Art;
  karte: KartenBetrag;
  /** Gebühr für eine andere Währung, um die das Guthaben zusätzlich sank; negativ, 0 ohne */
  gebuehr: Cents;
  /** Guthaben oder Art bestätigen Betrag und Richtung, nichts spricht dagegen */
  belegt: boolean;
}

/** Was eine Buchung am Guthaben änderte, mit der Probe gegen den Stand davor */
function probe(b: PliantBuchung, { richtung }: Art): Pick<Gelesen, "karte" | "gebuehr" | "belegt"> {
  const genannt = b.amount.value;
  const danach = euroStand(b);
  const unterschied = danach === null || b.vorher === null ? null : danach - b.vorher;
  const wert = b.fxFee?.fxFeeAmount;
  const gebuehr = wert?.currency === "EUR" ? Math.abs(wert.value) : 0;
  const passend = [0, gebuehr].find((g) => unterschied !== null && Math.abs(unterschied + g) === Math.abs(genannt));
  const betrag = unterschied !== null && passend !== undefined ? unterschied + passend : genannt;
  return {
    karte: { betrag, richtung },
    gebuehr: 0 - (passend ?? 0),
    belegt: richtung === 0 ? passend !== undefined : Math.sign(betrag) === richtung && (passend !== undefined || unterschied === null),
  };
}

/** Buchungen mit lesbarem Betrag, dazu der Grund bei denen, die OpenBuch nicht einordnen kann */
function einordnen(buchungen: readonly PliantBuchung[]) {
  const gelesen: Gelesen[] = [];
  const unklar: ImportBatch["unsupported"] = [];
  for (const b of buchungen) {
    const art = ARTEN[schluessel(b)];
    const danach = euroStand(b);
    if (b.amount.value === 0 && (danach === null || b.vorher === null || danach === b.vorher)) continue;
    const grund = !art
      ? `Pliant nennt die Art „${schluessel(b).replace(/\/$/, "").slice(0, 80)}“, die OpenBuch nicht kennt.`
      : b.amount.currency !== "EUR"
        ? `Pliant nennt für eine Buchung keinen Betrag in Euro (${b.amount.currency.slice(0, 10)}).`
        : b.amount.value === 0
          ? "Pliant nennt für eine Buchung den Betrag 0, das Guthaben änderte sich aber."
          : null;
    if (grund) unklar.push({ sourceEventId: b.accountEntryId, bookingDate: b.bookingDate, reason: grund });
    else gelesen.push({ buchung: b, art: art!, ...probe(b, art!) });
  }
  return { gelesen, unklar };
}

const haendler = ({ buchung: { umsatz: u } }: Gelesen) =>
  normalizeText(u?.merchantData?.displayName || u?.merchantRawData?.merchantLegalName || u?.merchantRawData?.merchantNameOther || "").slice(0, 200);

function beschriftung({ art, buchung: { umsatz: u, fxFee }, gebuehr }: Gelesen): string {
  const wert = fxFee?.fxFeeAmount;
  const enthalten = gebuehr === 0 && wert?.currency === "EUR" && wert.value !== 0 ? `Währungsgebühr ${formatEuro(Math.abs(wert.value))}` : "";
  const fremd = u?.transactionAmount ? fremdbetrag(u.transactionAmount.currency, u.transactionAmount.value) : "";
  return normalizeText([art.text, (u?.comment ?? "").slice(0, 300), fremd, enthalten].filter(Boolean).join(" · "));
}

const bewegung = (g: Gelesen, betrag: Cents, bezug: string | undefined): PspBewegung => ({
  id: g.buchung.accountEntryId,
  kind: g.art.kind,
  tag: g.buchung.bookingDate,
  betrag,
  gebuehr: g.gebuehr,
  text: beschriftung(g),
  ...(haendler(g) ? { name: haendler(g) } : {}),
  referenzen: {
    providerReference: g.buchung.transactionId ?? g.buchung.accountEntryId,
    eventCode: schluessel(g.buchung),
    ...(bezug ? { relatedEventId: bezug } : {}),
  },
});

/** Was die Beträge samt Art der Buchung über die Richtung sagen */
export const pliantBetraege = (buchungen: readonly PliantBuchung[]): KartenBetrag[] => einordnen(buchungen).gelesen.map((g) => g.karte);

/** Umsätze in einer Lesart; was ihr widerspricht, bleibt sichtbar draußen. `summe` bewegt das Guthaben bei Pliant bis zum Abruf */
export function pliantBewegungen(
  buchungen: readonly PliantBuchung[],
  lesart: Lesart,
  bis: string,
): { bewegungen: PspBewegung[]; unklar: ImportBatch["unsupported"]; summe: Cents } {
  const { gelesen, unklar } = einordnen(buchungen);
  const buchungZu = new Map(buchungen.map((b) => [b.transactionId, b.accountEntryId]));
  const alle = gelesen.flatMap((g) => {
    const betrag = wirkung(g.karte, lesart);
    const kauf = g.buchung.umsatz?.linkedTransactionId;
    // Liegt der Kauf vor dem Zeitraum, steht hier die Nummer seines Umsatzes bei Pliant
    if (betrag !== null) return bewegung(g, betrag, kauf ? (buchungZu.get(kauf) ?? kauf) : undefined);
    const reason = `Bei „${g.art.text}“ passt die Richtung nicht zu Betrag und Guthaben.`;
    unklar.push({ sourceEventId: g.buchung.accountEntryId, bookingDate: g.buchung.bookingDate, reason });
    return [];
  });
  return {
    bewegungen: alle.filter((b) => b.tag <= bis),
    unklar: unklar.filter((u) => u.bookingDate! <= bis),
    summe: alle.reduce((s, b) => s + b.betrag + b.gebuehr, 0),
  };
}

/** So viele Buchungen zeigt die Rückfrage */
const GEZEIGT = 30;

/** Rückfrage mit den neuesten Buchungen, die offenen zuerst gewählt; null, wenn Guthaben und Art jede belegen und es keinen anderen Anlass gibt */
export function pliantFrage(buchungen: readonly PliantBuchung[], anlass = ""): KartenFrage | null {
  const { gelesen } = einordnen(buchungen);
  const offen = gelesen.filter((g) => !g.belegt);
  if (offen.length === 0 && !anlass) return null;
  const gezeigt = new Set([...offen.toReversed(), ...gelesen.toReversed()].slice(0, GEZEIGT));
  const neueste = gelesen.filter((g) => gezeigt.has(g)).toSorted((a, b) => b.buchung.bookingDate.localeCompare(a.buchung.bookingDate));
  return kartenFrage(
    neueste,
    (g, betrag) => ({ tag: g.buchung.bookingDate, name: haendler(g), text: beschriftung(g), betrag }),
    anlass || `Das Guthaben, das Pliant nach jeder Buchung nennt, belegt nicht jede Richtung (offen: ${offen.length} von ${gelesen.length}).`,
  );
}
