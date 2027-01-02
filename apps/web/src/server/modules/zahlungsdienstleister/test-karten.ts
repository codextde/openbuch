import type postgres from "postgres";
import { pleoClient, pliantClient } from "@haben/import";
import { PLEO_FIRMA, pleoAntwort, type PleoAttrappe, pleoAttrappe, type PleoTestbuchung } from "@haben/import/pleo-attrappe";
import { PLIANT_KONTO, pliantAntwort, type PliantAttrappe, pliantAttrappe, type PliantTestbuchung } from "@haben/import/pliant-attrappe";

/* Für die Tests von Pleo und Pliant: feste Tage, eine Firma und je Test ein eigenes Konto beim Anbieter mit seiner Verbindung */

/** Mittags: Dann ist der Tag in UTC und nach deutscher Zeit derselbe */
export const HEUTE = new Date(new Date().setUTCHours(12, 0, 0, 0));
export const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString();
export const tagVor = (tage: number) => vor(tage).slice(0, 10);

export const firmaAnlegen = (sql: postgres.Sql) =>
  sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
            'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;

export const ACTOR = "test-user";

export const kauf = (id: string, betrag: number, tage: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => ({
  ...{ id, family: "CARD_PURCHASE", subFamily: "ONLINE", wirkung: betrag, settledAt: vor(tage), haendler: `Shop ${id}` },
  ...teile,
});
export const aufladung = (id: string, betrag: number, tage: number) => kauf(id, betrag, tage, { family: "WALLET", subFamily: "LOAD" });
export const pliantBuchung = (
  nummer: number,
  art: string,
  wirkung: number,
  tage: number,
  teile: Partial<PliantTestbuchung> = {},
): PliantTestbuchung => ({
  ...{ nummer, art, wirkung, tag: tagVor(tage) },
  ...teile,
});

type Psp = typeof import("./index.ts");
type Abfrage = (anfrage: Request) => Promise<Response>;
/** Schnittstelle je Zugang: Jede Firma sieht nur ihr Konto, unter ihrer eigenen Kennung */
const welten = new Map<string, { kennung: string; statt: string; antwort: Abfrage }>();

function abfrage(zugang: string): typeof fetch {
  const { kennung, statt, antwort } = welten.get(zugang)!;
  const anders = async (adresse: string, init?: RequestInit) => {
    const r = await antwort(new Request(adresse.replaceAll(kennung, statt), init));
    if (!r.headers.get("content-type")?.includes("json")) return r;
    return new Response((await r.text()).replaceAll(statt, kennung), { status: r.status, headers: r.headers });
  };
  return anders as unknown as typeof fetch;
}

export function attrappenEinhaengen(psp: Psp) {
  const sleep = async () => {};
  psp.pleoZugriff.client = ({ schluessel }) => pleoClient({ zugang: schluessel, fetch: abfrage(schluessel), sleep });
  psp.pliantZugriff.client = ({ clientId, clientSecret }) => pliantClient({ zugang: { clientId, clientSecret }, fetch: abfrage(clientId), sleep });
}

// let: laufende Nummer, damit jedes Konto eine eigene Kennung hat
let nummer = 0;

function kartenWelt(psp: Psp, sql: postgres.Sql, anbieter: "pleo" | "pliant", konto: string, eingabe: Record<string, string>, guthaben: () => number) {
  const stand = { jetzt: HEUTE.getTime(), id: "" };
  const quelle = { anbieter, konto };
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.id === stand.id)!;
  const karte = async () => (await verbindung()).karte!;
  const welt = {
    ...{ quelle, verbindung, karte },
    kontoId: async () => (await verbindung()).bankAccountId!,
    /** Verbindet oder ändert den ersten Tag */
    async verbinden(tage: number, config: Record<string, unknown> = anbieter === "pleo" ? { belege: false } : { kartenkonto: "" }) {
      const neu = stand.id === "";
      const { id } = await psp.speichereVerbindung(ACTOR, {
        ...{ ...(neu ? {} : { id: stand.id }), provider: anbieter, name: `${anbieter} ${konto.slice(-4)}`, eingabe: neu ? eingabe : {} },
        ...{ config, fetchFrom: tagVor(tage), rhythmus: "taeglich" },
      });
      stand.id = id;
    },
    async trennen() {
      await psp.entferneVerbindung(ACTOR, stand.id);
      stand.id = "";
    },
    /** Abgeschlossen nach dem letzten Abruf */
    eben: () => ({ settledAt: new Date(stand.jetzt + 1_000).toISOString() }),
    /** Jeder Abruf eine Minute nach dem vorigen, wie im Betrieb */
    async abrufen() {
      stand.jetzt += 60_000;
      return psp.abrufen(ACTOR, stand.id, new Date(stand.jetzt));
    },
    async verbindeUndRufeAb(tage: number) {
      await welt.verbinden(tage);
      return welt.abrufen();
    },
    entscheide: (betraege: Record<string, number>) =>
      psp.entscheideBuchungen(
        ACTOR,
        quelle,
        Object.entries(betraege).map(([id, betrag]) => ({ id, betrag })),
      ),
    async entscheideUndRufeAb(betraege: Record<string, number>) {
      await welt.entscheide(betraege);
      return welt.abrufen();
    },
    async trageEin(betrag: number, text = "Nachtrag", tag = tagVor(0)) {
      await psp.trageFehlendesEin(ACTOR, quelle, await welt.kontoId(), { id: crypto.randomUUID(), tag, betrag, text });
      return welt.abrufen();
    },
    /** Was im Konto steht, ohne verrechnete Paare, nach der Kennung beim Anbieter */
    async umsaetze(): Promise<Record<string, number>> {
      const zeilen = await sql`select bank_reference as id, amount::int as betrag from bank_transactions t
        where bank_account_id = ${await welt.kontoId()} and not haben_bank_neutralized(t.id) order by booking_date, bank_reference`;
      return Object.fromEntries(zeilen.map((u) => [String(u.id).replace(/~\d+$/, ""), u.betrag]));
    },
    anfang: async () =>
      (await sql`select cutoff::text as tag, amount::int as betrag from bank_opening_balances where bank_account_id = ${await welt.kontoId()} order by created_at`).map(
        (z) => [z.tag, z.betrag],
      ),
    /** Wartende Buchungen mit ihrem Vorschlag, je Gruppe */
    wartend: async () => (await karte()).wartend.map((g) => [g.art, g.unterschied, Object.fromEntries(g.zeilen.map((z) => [z.id, z.vorschlag]))]),
    /** Stand in OpenBuch gegen das Guthaben, und was OpenBuch selbst dazu sagt */
    async vergleich() {
      const { inOpenBuch, differenz, wartend } = await karte();
      return { fehlt: inOpenBuch === null ? null : guthaben() - inOpenBuch, differenz, wartend: wartend.reduce((s, g) => s + g.zeilen.length, 0) };
    },
  };
  return welt;
}

/** Alles im Konto, und der Stand ist der des Anbieters */
export const GEHT_AUF = { fehlt: 0, differenz: 0, wartend: 0 };

export function pleoWelt(psp: Psp, sql: postgres.Sql, teile: Partial<PleoAttrappe> = {}) {
  const n = ++nummer;
  const a = pleoAttrappe({ ...teile, schluessel: `pleo-testschluessel-${n}` });
  const kennung = `23456789-abcd-ef01-2345-${String(n).padStart(12, "0")}`;
  const schnittstelle = { kennung, statt: PLEO_FIRMA, antwort: (anfrage: Request) => pleoAntwort(a, anfrage) };
  welten.set(a.schluessel, schnittstelle);
  return {
    ...kartenWelt(psp, sql, "pleo", kennung, { schluessel: a.schluessel }, () => a.guthaben),
    ...{ a, schnittstelle },
    /** Neue Buchungen samt ihrer Wirkung auf das Guthaben */
    dazu(...buchungen: PleoTestbuchung[]) {
      a.buchungen.push(...buchungen);
      a.guthaben += buchungen.reduce((s, b) => s + b.wirkung, 0);
    },
  };
}
export type PleoWelt = ReturnType<typeof pleoWelt>;

export function pliantWelt(psp: Psp, sql: postgres.Sql, teile: Partial<PliantAttrappe> = {}) {
  const n = ++nummer;
  const a = pliantAttrappe({ ...teile, clientId: `pliant-testclient-${n}` });
  const kennung = `3fa85f64-5717-4562-b3fc-9${String(n).padStart(11, "0")}`;
  const schnittstelle = { kennung, statt: PLIANT_KONTO, antwort: (anfrage: Request) => pliantAntwort(a, anfrage) };
  welten.set(a.clientId, schnittstelle);
  const guthaben = () => a.buchungen.reduce((s, b) => s + b.wirkung, 0);
  return { ...kartenWelt(psp, sql, "pliant", kennung, { clientId: a.clientId, clientSecret: a.clientSecret }, guthaben), a, schnittstelle };
}
