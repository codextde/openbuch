import { type Cents, datumText } from "@haben/core";
import { eq } from "drizzle-orm";
import { ZAHLUNG_FRAGE } from "../../../../lib/zahlung-frage.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { umsatzGlaeubiger } from "../../../db/openbuch/bankabgleich.ts";
import { UserError } from "../../../errors.ts";
import { unter } from "../auto-umsaetze.ts";
import { type BelegDerZahlung, belegeZuUmsaetzen, UMHAENGBAR, type ZahlungZumBeleg } from "./zahlung-zum-beleg.ts";

/*
 * Ist ein Beleg bezahlt, bevor er gebucht ist, kommt seine Abbuchung oft vor der Buchung. Solange wartet sie: Eine Regel oder ein
 * gelernter Vorschlag buchte die Ausgabe sonst ein zweites Mal, und der Beleg bliebe offen. Mit dem Buchen des Belegs ordnet
 * OpenBuch sie zu (zahlung-umhaengen.ts). Gehört sie nur wahrscheinlich dazu, fragt der Bankabgleich einmal.
 */

const belegName = ({ name, nummer }: BelegDerZahlung) => `${nummer ? `Beleg ${nummer}` : "Beleg ohne Nummer"}${name ? ` von ${name}` : ""}`;
const belegNamen = (belege: readonly BelegDerZahlung[]) => belege.map(belegName).join(" und ");

interface Ziel {
  transactionId: string;
  kind: string;
  documentId?: string | null;
  invoiceId?: string | null;
}

const umhaengbar = (kind: string) => (UMHAENGBAR as readonly string[]).includes(kind);

/**
 * Wozu diese Abbuchungen gehören, `null` zu nichts. Ob eine einen bezahlten Beleg noch einmal bezahlt, zählt nur für Kategorien und
 * einfache Buchungsarten, und die Suche danach lädt alle Belege über ihren Betrag.
 */
async function zahlungenFuer(ziele: readonly Ziel[], tx: Tx): Promise<Map<string, ZahlungZumBeleg | null>> {
  const t = schema.bankTransactions;
  const einfache = new Set(ziele.filter((z) => umhaengbar(z.kind)).map((z) => z.transactionId));
  const ids = [...new Set(ziele.map((z) => z.transactionId))];
  const umsaetze = await tx.select({ id: t.id, amount: t.amount }).from(t).where(unter(t.id, ids));
  const andere = umsaetze.filter((u) => !einfache.has(u.id));
  const ohneBezahlte = await belegeZuUmsaetzen(andere, tx, { auchBezahlte: false });
  const genauer = umsaetze.filter((u) => einfache.has(u.id) || ohneBezahlte.get(u.id)?.stand);
  const genau = await belegeZuUmsaetzen(genauer, tx);
  return new Map([...umsaetze.map((u) => [u.id, null] as const), ...ohneBezahlte, ...genauer.map((u) => [u.id, genau.get(u.id) ?? null] as const)]);
}

/** Was eine Sammelbuchung über ihre Abbuchungen schon weiß, je Transaktion */
interface Vorwissen {
  zu: Map<string, ZahlungZumBeleg | null>;
  umsaetze: ReadonlyMap<string, { betrag: Cents; glaeubiger: string | null }>;
  /** Was sie schon an Belege gezahlt hat und was diese kosteten: Eine weitere Abbuchung darüber kann eine zweite Zahlung sein */
  bezahlt: Set<Cents>;
}
const vorwissen = new WeakMap<Tx, Vorwissen>();

/**
 * Vor einer Sammelbuchung einmal für alle ihre Abbuchungen: Jede Zuordnung lüde sonst für sich alle wartenden Belege, bei tausend
 * Abbuchungen tausendmal dieselben. Danach fragt pruefeWartetNicht nur noch zu denen neu, für die eine Zuordnung davor etwas ändert.
 */
export async function pruefeGemeinsam(tx: Tx, ziele: readonly Ziel[]): Promise<void> {
  const [t, g] = [schema.bankTransactions, umsatzGlaeubiger];
  const ids = ziele.map((z) => z.transactionId);
  const umsaetze = await tx
    .select({ id: t.id, betrag: t.amount, glaeubiger: g.glaeubigerId })
    .from(t)
    .leftJoin(g, eq(g.transactionId, t.id))
    .where(unter(t.id, ids));
  vorwissen.set(tx, { zu: await zahlungenFuer(ziele, tx), umsaetze: new Map(umsaetze.map((u) => [u.id, u])), bezahlt: new Set() });
}

/** Eine aufgehobene Zuordnung macht Belege und Abbuchungen wieder offen */
export const vergissGemeinsames = (tx: Tx) => vorwissen.delete(tx);

async function zahlungZu(tx: Tx, ziel: Ziel): Promise<ZahlungZumBeleg | null> {
  const wissen = vorwissen.get(tx);
  const bekannt = wissen?.zu.get(ziel.transactionId);
  const vielleichtDoppelt = umhaengbar(ziel.kind) && wissen?.bezahlt.has(wissen.umsaetze.get(ziel.transactionId)?.betrag ?? 0);
  if (bekannt !== undefined && !vielleichtDoppelt) return bekannt;
  return (await zahlungenFuer([ziel], tx)).get(ziel.transactionId) ?? null;
}

/** Eine Kategorie ändert an keinem Beleg etwas, alles andere an denen, zu denen die Abbuchung gehören kann */
async function merkeZuordnung(tx: Tx, ziel: Ziel & { amount: Cents }): Promise<void> {
  const wissen = vorwissen.get(tx);
  if (!wissen || umhaengbar(ziel.kind)) return;
  // Mit dem Beleg lernt OpenBuch, dass sein Lieferant mit dieser Gläubiger-ID einzieht
  const glaeubiger = ziel.documentId ? wissen.umsaetze.get(ziel.transactionId)?.glaeubiger : null;
  for (const [id, zahlung] of wissen.zu) if (zahlung || (glaeubiger && wissen.umsaetze.get(id)?.glaeubiger === glaeubiger)) wissen.zu.delete(id);
  if (!ziel.documentId) return;
  const d = schema.documents;
  const [beleg] = await tx.select({ brutto: d.gross }).from(d).where(eq(d.id, ziel.documentId));
  wissen.bezahlt.add(ziel.amount).add(-(beleg?.brutto ?? 0));
}

/** Vor jeder Zuordnung einer Abbuchung (settlement-store.ts), gleich auf welchem Weg sie kommt */
export async function pruefeWartetNicht(tx: Tx, ziel: Ziel & { amount: Cents }): Promise<void> {
  const zahlung = await zahlungZu(tx, ziel);
  darfWoandershin(zahlung, ziel);
  await merkeZuordnung(tx, ziel);
}

function darfWoandershin(zahlung: ZahlungZumBeleg | null, ziel: Ziel): void {
  if (!zahlung?.stand || zahlung.belege.some((b) => b.documentId === ziel.documentId)) return;
  const namen = belegNamen(zahlung.belege);
  if (zahlung.stand === "wartet")
    throw new UserError(
      `Diese Abbuchung bezahlt ${namen}, noch nicht gebucht. Buche den Beleg, dann ordnet OpenBuch sie ihm zu. Soll sie woandershin, wähle am Umsatz „Gehört nicht dazu“.`,
    );
  if (zahlung.stand === "doppelt") {
    if (!umhaengbar(ziel.kind)) return;
    throw new UserError(
      `${namen} ist schon am ${datumText(zahlung.bezahltAm!)} bezahlt, diese Abbuchung zahlt dasselbe noch einmal. Behalte sie am Umsatz als Forderung, oder wähle dort „Anders zuordnen“.`,
    );
  }
  // Wer sie einer anderen Rechnung oder einem anderen Beleg zuordnet, hat die Frage beantwortet
  if (ziel.documentId || ziel.invoiceId) return;
  throw new UserError(`Gehört diese Abbuchung zu ${namen}? Öffne den Umsatz und antworte mit „Ja“ oder „Nein“. Gebucht ist noch nichts.`, {
    felder: [ZAHLUNG_FRAGE],
  });
}
