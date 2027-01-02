import type { Cents } from "@haben/core";
import { z } from "zod";
import { fetchWithTimeout, noAnswerText, REQUEST_TIMEOUT_MS } from "../fetch-timeout.ts";
import { PspApiError, type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";

/*
 * Umsätze und Guthaben aus Pliant mit dem eigenen API-Zugang (https://customer-api.getpliant.com, Customer API 2.1.0). Mit Client-ID und
 * Secret holt OpenBuch ein Token, das einen Tag gilt. Was OpenBuch aus den Buchungen liest, steht in pliant-richtung.ts.
 */

const TOKEN_URL = "https://infinnityprodinternal.eu.auth0.com/oauth/token";
const JE_SEITE = 500;
/** Für kurze Listen und je Anfrage nach Händlern */
const JE_KURZER_SEITE = 100;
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

/** Alle Seiten nacheinander, bis nichts mehr kommt oder `genug` erfüllt ist; die erste trägt laut Referenz die Nummer 0 */
async function seiten<T>(groesse: number, hole: (nummer: number) => Promise<Seite<T>>, genug: (seite: readonly T[]) => boolean = () => false) {
  const liste: T[] = [];
  for (const nummer of Array.from({ length: MAX_SEITEN }, (_, i) => i)) {
    const { data, hasNextPage } = await hole(nummer);
    liste.push(...data);
    if (hasNextPage === false || (!hasNextPage && data.length < groesse)) return { liste, bisAnfang: true };
    if (!hasNextPage) throw new PspApiError("Pliant sagt nicht, ob nach dieser Seite noch etwas kommt.", 0);
    if (data.length === 0) break;
    if (genug(data)) return { liste, bisAnfang: false };
  }
  throw new PspApiError("Pliant nennt kein Ende der Liste.", 0);
}
const alleSeiten = async <T>(groesse: number, hole: (nummer: number) => Promise<Seite<T>>) => (await seiten(groesse, hole)).liste;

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
    for (const ab of Array.from({ length: Math.ceil(eindeutig.length / JE_KURZER_SEITE) }, (_, i) => i * JE_KURZER_SEITE)) {
      const transactionIds = eindeutig.slice(ab, ab + JE_KURZER_SEITE);
      const liste = await alleSeiten(JE_KURZER_SEITE, (page) =>
        abfrage("/transactions/details", umsatzseite, { transactionIds, pagination: { page, limit: JE_KURZER_SEITE } }),
      );
      for (const u of liste) gefunden.set(u.transactionId, u);
    }
    return gefunden;
  }

  /**
   * Buchungen eines Kontos ab `start`, dazu der Stand nach der letzten; `anfang` stand vor der ersten überhaupt darauf. Liest nach der
   * laufenden Nummer zurück, bis eine ganze Seite vor `von` liegt: Eine nachgetragene Buchung steht so auch mit altem Tag darunter.
   */
  async function einKonto(konto: PliantKonto, start: string, von: string, anfang: Cents | null) {
    const filter = { sortDirection: "DESC", limit: String(JE_SEITE) };
    const { liste, bisAnfang } = await seiten(
      JE_SEITE,
      (page) => eintraege(konto, { ...filter, page: String(page) }),
      (seite) => seite.every((e) => e.bookingDate < von),
    );
    const reihe = gereiht(liste);
    const buchungen = reihe.map((e, i) => ({ ...e, vorher: i > 0 ? euroStand(reihe[i - 1]) : bisAnfang ? anfang : null }));
    return { buchungen: buchungen.filter((b) => b.bookingDate >= start), stand: reihe.length > 0 ? euroStand(reihe.at(-1)) : anfang };
  }

  return {
    /** Kartenkonten aller Organisationen, für die der Zugang gilt */
    async kartenkonten(): Promise<PliantKonto[]> {
      const firmen = await alleSeiten(JE_KURZER_SEITE, (page) =>
        abfrage(`/organizations?${new URLSearchParams({ limit: String(JE_KURZER_SEITE), page: String(page) })}`, organisationen),
      );
      const konten: PliantKonto[] = [];
      for (const organizationId of new Set(firmen.map((f) => f.organizationId))) {
        const { data } = await abfrage(`/card-accounts?${new URLSearchParams({ organizationId })}`, kontenliste);
        konten.push(...data.map((k) => ({ ...k, organizationId })));
      }
      return konten;
    },
    /**
     * Buchungen eines Kontos und seiner Vorgänger ab `von` und, was später nachgetragen wurde, ab `start`; dazu das gebuchte Guthaben
     * jetzt, null, wenn Pliant es nicht nennt
     */
    async buchungen(kette: readonly PliantKonto[], start: string, von = start): Promise<{ buchungen: PliantBuchung[]; guthaben: Cents | null }> {
      const alle: PliantBuchung[] = [];
      // let: Stand nach der letzten Buchung; ein neues Konto fängt laut Anleitung bei 0 an, ein Nachfolger beim Stand des alten
      let guthaben: Cents | null = 0;
      for (const konto of kette) {
        const { buchungen, stand } = await einKonto(konto, start, von, guthaben);
        alle.push(...buchungen);
        guthaben = stand;
      }
      return { guthaben, buchungen: alle };
    },
    /** Ergänzt Händler, Notiz und ursprünglichen Kauf */
    async mitUmsaetzen(buchungen: readonly PliantBuchung[]): Promise<PliantBuchung[]> {
      const details = await umsaetze(buchungen.flatMap((b) => b.transactionId ?? []));
      return buchungen.map((b) => ({ ...b, umsatz: b.transactionId ? details.get(b.transactionId) : undefined }));
    },
    /** Liest eine Buchung mit ihrem Händler, um beide Rechte des Zugangs zu prüfen */
    async probe(konto: PliantKonto): Promise<void> {
      const { data } = await eintraege(konto, { sortDirection: "DESC", limit: String(JE_KURZER_SEITE), page: "0" });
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
