import { addDays, germanDay } from "@haben/core";
import { z } from "zod";
import { ladeBegrenzt } from "../begrenzt-laden.ts";
import { noAnswerText } from "../fetch-timeout.ts";
import { IMPORT_CONTRACT_VERSION, type ImportBatch, type ImportMovement } from "../importvertrag/index.ts";
import { apiBetragInCent, normalizeIban, normalizeText } from "../text.ts";
import type { ParsedStatement, ParsedTransaction } from "../types.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";

/*
 * Umsätze und Belegdateien aus Qonto mit dem eigenen API-Schlüssel (https://docs.qonto.com/api-reference/business-api): Login und
 * geheimer Schlüssel stehen mit Doppelpunkt im Kopf `Authorization`, ohne Base64. Der Schlüssel darf lesen, nicht zahlen.
 */

const konto = z.object({
  id: z.string().min(1),
  iban: z.string().nullish(),
  name: z.string().nullish(),
  currency: z.string(),
  status: z.string().nullish(),
  is_external_account: z.boolean().nullish(),
});
const organisation = z.object({ organization: z.object({ slug: z.string().min(1), bank_accounts: z.array(konto) }) });
export type QontoKonto = z.infer<typeof konto>;

const gegenseite = z.object({ counterparty_account_number: z.string().nullish(), counterparty_account_number_format: z.string().nullish() }).nullish();
const datei = z.object({ id: z.string().min(1), file_name: z.string(), url: z.string() });
const umsatz = z.object({
  id: z.string().min(1),
  bank_account_id: z.string().nullish(),
  amount: z.number(),
  side: z.enum(["credit", "debit"]),
  operation_type: z.string(),
  currency: z.string(),
  local_amount: z.number().nullish(),
  local_currency: z.string().nullish(),
  label: z.string().nullish(),
  settled_at: z.iso.datetime({ offset: true }).nullish(),
  status: z.string(),
  note: z.string().nullish(),
  reference: z.string().nullish(),
  transfer: gegenseite,
  income: gegenseite,
  direct_debit: gegenseite,
  attachments: z.array(datei).nullish(),
});
export type QontoUmsatz = z.infer<typeof umsatz>;
const seite = z.object({ transactions: z.array(umsatz), meta: z.object({ next_page: z.number().int().nullish() }) });

/** Die Datei wird auch beim nächsten Abruf zu groß sein */
export class QontoDateiZuGross extends Error {}

const MIT_DATEI = { with_attachments: "true", "includes[]": "attachments" };

/** Qonto gibt je Suche höchstens 10.000 Zeilen heraus; ein Vierteljahr bleibt für ein kleines Unternehmen weit darunter */
const FENSTER_TAGE = 90;

export function qontoClient(optionen: PspOptionen & { login: string }) {
  const abfrage = pspAbfrage(optionen, {
    name: "Qonto",
    basis: "https://thirdparty.qonto.com",
    headers: { authorization: `${optionen.login}:${optionen.zugang}` },
    grund: (a) => z.object({ errors: z.array(z.object({ detail: z.string() })) }).safeParse(a).data?.errors[0]?.detail,
  });
  /** Alle Seiten einer Suche; der Zeitraum steht in `suche` */
  async function alle(suche: Record<string, string>): Promise<QontoUmsatz[]> {
    const liste: QontoUmsatz[] = [];
    // let: Nummer der nächsten Seite
    let nummer: number | null | undefined = 1;
    while (nummer) {
      const query = new URLSearchParams({ ...suche, "status[]": "completed", per_page: "100", page: String(nummer) });
      const { transactions, meta } = await abfrage(`/v2/transactions?${query}`, seite);
      liste.push(...transactions);
      nummer = meta.next_page;
    }
    return liste;
  }
  const zeitraum = (von: string, bis: string) => ({ settled_at_from: `${von}T00:00:00.000Z`, settled_at_to: `${bis}T23:59:59.999Z` });
  return {
    organisation: async () => (await abfrage("/v2/organization", organisation)).organization,
    /** Gebuchte Umsätze eines Kontos; der Rand liegt in UTC, deshalb einen Tag weiter */
    async umsaetze(kontoId: string, von: string, bis: string, { mitDatei = false } = {}): Promise<QontoUmsatz[]> {
      const liste: QontoUmsatz[] = [];
      for (const [ab, ende] of fenster(addDays(von, -1), bis)) {
        liste.push(...(await alle({ bank_account_id: kontoId, sort_by: "settled_at:asc", ...(mitDatei ? MIT_DATEI : {}), ...zeitraum(ab, ende) })));
      }
      return [...new Map(liste.map((u) => [u.id, u])).values()];
    },
    /** Umsätze mit Dateien, die sich seit `seit` geändert haben: So kommt auch ein Beleg, der erst Wochen später fotografiert wird */
    geaenderteMitDatei: (kontoId: string, seit: string) => alle({ bank_account_id: kontoId, sort_by: "updated_at:asc", ...MIT_DATEI, updated_at_from: seit }),
    /** Lädt eine Datei von ihrer Adresse, die Qonto für 30 Minuten freigibt; der Schlüssel geht dorthin nicht mit */
    async datei(adresse: string, maxBytes: number): Promise<Uint8Array> {
      if (!optionen.baseUrl && !adresse.startsWith("https://")) throw new PspApiError("Qonto nennt für die Datei keine sichere Adresse.", 0);
      const holen = optionen.fetch ?? globalThis.fetch;
      const nichtDa = (cause: unknown) => new PspApiError(noAnswerText("Qonto", cause), 0);
      const antwort = await holen(adresse, { redirect: "error", signal: AbortSignal.timeout(60_000) }).catch((cause: unknown) => {
        throw nichtDa(cause);
      });
      if (!antwort.ok) throw new PspApiError(`Qonto gibt die Datei nicht heraus (HTTP ${antwort.status}).`, antwort.status);
      const bytes = await ladeBegrenzt(antwort, maxBytes).catch((cause: unknown) => {
        throw nichtDa(cause);
      });
      if (!bytes) throw new QontoDateiZuGross();
      return bytes;
    },
  };
}
export type QontoClient = ReturnType<typeof qontoClient>;

/** Zerlegt einen Zeitraum in Stücke von höchstens 90 Tagen */
function fenster(von: string, bis: string): [string, string][] {
  const ende = addDays(von, FENSTER_TAGE - 1);
  return ende >= bis ? [[von, bis]] : [[von, ende], ...fenster(addDays(ende, 1), bis)];
}

export const qontoTag = (u: Pick<QontoUmsatz, "settled_at">) => (u.settled_at ? germanDay(new Date(u.settled_at)) : null);

/** Betrag mit Vorzeichen in Cent; eine JSON-Zahl wie 12.5 über ihren Text statt über eine Gleitkommarechnung */
export function qontoBetrag(u: Pick<QontoUmsatz, "amount" | "side">): number | null {
  const cent = apiBetragInCent(String(u.amount));
  return cent === null ? null : u.side === "debit" ? -Math.abs(cent) : Math.abs(cent);
}

const ARTEN: Record<string, string> = {
  card: "Kartenzahlung",
  transfer: "Überweisung",
  income: "Eingang",
  direct_debit: "Lastschrift",
  qonto_fee: "Gebühr",
  cheque: "Scheck",
  swift_income: "Auslandszahlung",
  card_acquirer_payout: "Auszahlung Kartenzahlungen",
};

function zweck(u: QontoUmsatz): string {
  const original = u.local_currency && u.local_currency !== u.currency && u.local_amount != null ? `${u.local_amount} ${u.local_currency}` : "";
  return normalizeText([u.reference ?? "", u.note ?? "", original].filter(Boolean).join(" · ")) || (ARTEN[u.operation_type] ?? u.operation_type);
}

function gegenIban(u: QontoUmsatz): string | undefined {
  const seite = u.transfer ?? u.income ?? u.direct_debit;
  return seite?.counterparty_account_number_format === "IBAN" ? normalizeIban(seite.counterparty_account_number ?? undefined) : undefined;
}

/** Lieferung für `storeBatch` und derselbe Abruf als Kontoauszug */
export function qontoAbruf({
  konto: { id, iban, name },
  umsaetze,
  von,
  bis,
  fetchedAt,
  fetchId,
}: {
  konto: QontoKonto;
  umsaetze: readonly QontoUmsatz[];
  von: string;
  bis: string;
  fetchedAt: string;
  fetchId: string;
}): { batch: ImportBatch; statement: ParsedStatement; eventOf: (t: ParsedTransaction) => string | undefined } {
  const movements: ImportMovement[] = [];
  const unsupported: ImportBatch["unsupported"] = [];
  const transactions: ParsedTransaction[] = [];
  for (const u of umsaetze) {
    const [tag, amount] = [qontoTag(u), qontoBetrag(u)];
    if (tag && (tag < von || tag > bis)) continue;
    if (!tag || amount === null || u.currency !== "EUR") {
      const reason = u.currency === "EUR" ? "Ohne Buchungstag oder lesbaren Betrag." : `Umsatz in ${u.currency}, OpenBuch übernimmt nur Euro.`;
      unsupported.push({ sourceEventId: u.id, ...(tag ? { bookingDate: tag } : {}), reason });
      continue;
    }
    const counterpartyName = normalizeText(u.label ?? "");
    const [purpose, counterpartyIban] = [zweck(u), gegenIban(u)];
    const kind = u.operation_type === "qonto_fee" ? "fee" : "payment";
    movements.push({
      sourceEventId: u.id,
      component: "main",
      kind,
      bookingDate: tag,
      sourceTimestamp: u.settled_at!,
      amount,
      currency: "EUR",
      ...(counterpartyName ? { counterpartyName } : {}),
      ...(counterpartyIban ? { counterpartyIban } : {}),
      purpose,
      references: { providerReference: u.id, eventCode: u.operation_type },
    });
    transactions.push({
      bookingDate: tag,
      amount,
      currency: "EUR",
      counterpartyName,
      ...(counterpartyIban ? { counterpartyIban } : {}),
      purpose,
      type: ARTEN[u.operation_type] ?? u.operation_type,
      bankReference: u.id,
      index: transactions.length,
    });
  }
  const batch: ImportBatch = {
    contractVersion: IMPORT_CONTRACT_VERSION,
    provider: "qonto",
    externalAccountId: id,
    idempotencyKey: fetchId,
    fetchedAt,
    coverage: { from: von, to: bis },
    part: { fetchId, index: 0, last: true },
    movements,
    balances: [],
    unsupported,
  };
  const statement: ParsedStatement = {
    format: "qonto",
    accountIban: normalizeIban(iban ?? undefined),
    accountName: normalizeText(name ?? "") || undefined,
    currency: "EUR",
    periodFrom: von,
    periodTo: bis,
    transactions,
    warnings: [],
  };
  return { batch, statement, eventOf: (t) => t.bankReference };
}
