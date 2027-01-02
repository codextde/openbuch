import type { Cents } from "@haben/core";
import { z } from "zod";
import { ladeBelegdatei } from "./belegdatei.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";

/*
 * Ausgaben, Guthaben und Belege aus Pleo mit dem eigenen API-Schlüssel (https://developers.pleo.io): Accounting Entries API und Balance
 * API unter external.pleo.io, nicht die Schnittstelle unter openapi.pleo.io, die am 1.6.2027 endet. Der Schlüssel steht als Benutzername
 * in HTTP Basic, das Passwort bleibt leer.
 *
 * Was OpenBuch aus den Buchungen liest, steht in pleo-richtung.ts.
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
  /** Blättert durch eine Suche, bis `genug` erfüllt ist oder nichts mehr kommt; jede Zeile einmal, auch wenn sie auf zwei Seiten stand */
  async function suche<T extends { id: string }>(
    pfad: string,
    schema: z.ZodType<Seite<T>>,
    { query, filter, genug = () => false }: { query: Record<string, string>; filter: object; genug?: (liste: readonly T[]) => boolean },
  ): Promise<T[]> {
    const gefunden = new Map<string, T>();
    // let: Stelle, nach der die nächste Seite beginnt
    let nach: string | null = null;
    for (const _ of Array.from({ length: MAX_SEITEN })) {
      const blaettern = new URLSearchParams({ ...query, ...(nach ? { after: nach } : {}) });
      const { data, pagination }: Seite<T> = await abfrage(`${pfad}?${blaettern}`, schema, filter);
      for (const zeile of data) gefunden.set(zeile.id, zeile);
      const { hasNextPage, endCursor } = pagination.pageInfo ?? pagination;
      if (hasNextPage === false || genug([...gefunden.values()])) return [...gefunden.values()];
      if (!hasNextPage && data.length < Number(query.limit)) return [...gefunden.values()];
      if (!hasNextPage) throw new PspApiError("Pleo sagt nicht, ob nach dieser Seite noch etwas kommt.", 0);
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
