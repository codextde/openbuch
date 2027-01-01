import {
  abschluss,
  type Cents,
  ERGEBNISVORTRAG,
  ergebnisZiele,
  type Ergebnisanteil,
  GESETZLICHE_VERTEILUNG,
  type GesellschafterRolle,
  gewinnanteile,
  gewinnermittlungImJahr,
  inCents,
  isPersonengesellschaft,
  type Kapitalkonto,
  verteileErgebnis,
  type Verteilungsregel,
  VORAB_ARTEN,
  type Vorab,
  type Wirtschaftsjahr,
} from "@haben/core";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { profitAdvances, profitDistributions, profitRules } from "../../../db/openbuch/gesellschafter.ts";
import { UserError } from "../../../errors.ts";
import { firmaImJahr, ledgerRange, saldenliste } from "../../buchhaltung/index.ts";
import {
  einlageAm,
  gbrPartnerNumberSchema,
  gbrSharesSchema,
  type Gesellschafter,
  gesellschafterListe,
  loadCompany,
  schreibeGbrShares,
  wirtschaftsjahrDerFirma,
  wirtschaftsjahrEinstellung,
} from "../../stammdaten/index.ts";
import { type Kapitalkonten, kapitalkonten } from "./kapital.ts";
import { offenesAnfangskapital } from "./kapital-buchen.ts";

/*
 * Ergebnisverteilung eines Jahres: Schlüssel (gbr_shares), dazu was der Vertrag vorweg gewährt. Der Vertrag gilt weiter, bis ein
 * späteres Jahr ihn ändert; seine festen Beträge gehören zu ihm.
 */

export const verteilungSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  regel: z.object({
    zins: z.number().int().min(0).max(10_000),
    zinsBasis: z.enum(["fest", "gesamt"]),
    nurAusGewinn: z.boolean(),
    gewinnVollhafter: z.enum(["variabel", "darlehen"]),
    gewinnTeilhafter: z.enum(["variabel", "darlehen"]),
    verlustkonto: z.boolean(),
  }),
  vorab: z
    .array(z.object({ partner: gbrPartnerNumberSchema, art: z.enum(VORAB_ARTEN), betrag: inCents(z.number().int().min(1).max(100_000_000_000)) }))
    .max(200)
    .refine((v) => new Set(v.map((x) => `${x.partner}:${x.art}`)).size === v.length, "Jede Art je Gesellschafter einmal eintragen."),
  schluessel: gbrSharesSchema,
});

export interface Vertrag {
  regel: Verteilungsregel;
  vorab: Vorab[];
  /** Jahr, seit dem er gilt; null = gesetzliche Verteilung */
  seit: number | null;
}

export async function vertragFuer(year: number, q: Db | Tx = db): Promise<Vertrag> {
  const [r] = await q.select().from(profitRules).where(lte(profitRules.year, year)).orderBy(desc(profitRules.year)).limit(1);
  if (!r) return { regel: GESETZLICHE_VERTEILUNG, vorab: [], seit: null };
  const vorab = await q
    .select({ partner: profitAdvances.partnerNumber, art: profitAdvances.kind, betrag: profitAdvances.amount })
    .from(profitAdvances)
    .where(eq(profitAdvances.year, r.year))
    .orderBy(asc(profitAdvances.partnerNumber), asc(profitAdvances.kind));
  return {
    regel: {
      zins: r.interest,
      zinsBasis: r.interestBasis,
      nurAusGewinn: r.onlyFromProfit,
      gewinnVollhafter: r.generalAccount,
      gewinnTeilhafter: r.limitedAccount,
      verlustkonto: r.lossAccount,
    },
    vorab,
    seit: r.year,
  };
}

/** Woher der Schlüssel kommt; ohne eigenen des Jahres die Reihenfolge des § 709 Abs. 3 BGB. „offen“: Die Personen haben gewechselt */
export type Schluesselquelle = "jahr" | "vorjahr" | "einlagen" | "koepfe" | "offen";
type Schluessel = { quelle: Schluesselquelle; gewichte: Map<number, number> };

/** Schlüssel, mit dem das Jahr gebucht ist */
async function gebuchterSchluessel(year: number, q: Db | Tx): Promise<Schluessel | null> {
  const [buchung] = await verteilungsbuchungen(year, q);
  if (!buchung) return null;
  const [satz] = await q.select({ figures: profitDistributions.figures }).from(profitDistributions).where(eq(profitDistributions.id, buchung.sourceId));
  return satz ? { quelle: satz.figures.schluessel.quelle, gewichte: new Map(satz.figures.schluessel.gewichte) } : null;
}

async function schluesselFuer(year: number, liste: readonly Gesellschafter[], jahr: Wirtschaftsjahr, q: Db | Tx): Promise<Schluessel> {
  const s = schema.gbrShares;
  const rows = await q.select({ year: s.year, partner: s.partnerNumber, gewicht: s.weight }).from(s).where(lte(s.year, year));
  const juengstes = Math.max(...rows.map((r) => r.year));
  const vertraglich = rows.filter((r) => r.year === juengstes);
  const gewichte = new Map(vertraglich.map((r) => [r.partner, r.gewicht]));
  if (juengstes === year && vertraglich.some((r) => r.gewicht > 0)) return { quelle: "jahr", gewichte };
  const gebucht = await gebuchterSchluessel(year, q);
  if (gebucht) return gebucht;
  const dabei = liste.filter((g) => beteiligt(g, jahr));
  if (vertraglich.some((r) => r.gewicht > 0)) {
    // Eine Vereinbarung gilt weiter, aber nur unter denselben Personen
    const dieselben = dabei.every((g) => gewichte.has(g.number)) && vertraglich.every((r) => r.gewicht === 0 || dabei.some((g) => g.number === r.partner));
    return dieselben ? { quelle: "vorjahr", gewichte } : { quelle: "offen", gewichte: new Map() };
  }
  const einlagen = dabei.map((g) => einlageAm(g, jahr.bis).agreed);
  const teiler = einlagen.reduce(ggt, 0);
  // Wer keine Einlage vereinbart hat, bekommt neben den anderen nichts: Das Verhältnis der Beiträge geht den Köpfen vor
  if (teiler > 0) return { quelle: "einlagen", gewichte: new Map(dabei.map((g, i) => [g.number, (einlagen[i] ?? 0) / teiler])) };
  return { quelle: "koepfe", gewichte: new Map(dabei.map((g) => [g.number, 1])) };
}

const ggt = (a: number, b: number): number => (b === 0 ? a : ggt(b, a % b));
export const beteiligt = (g: Gesellschafter, jahr: Wirtschaftsjahr) =>
  (g.enteredOn === null || g.enteredOn <= jahr.bis) && (g.leftOn === null || g.leftOn >= jahr.von);

export interface VerteilungsZeile {
  number: number;
  name: string;
  rolle: GesellschafterRolle;
  gewicht: number;
  zinskapital: Cents;
  anteil: Ergebnisanteil;
  /** Konten, auf die der Anteil geht; ohne Bilanz leer */
  ziele: Partial<Record<Kapitalkonto, Cents>>;
}

export interface Verteilung {
  year: number;
  jahr: Wirtschaftsjahr;
  ergebnis: Cents;
  bilanz: boolean;
  vertrag: Vertrag;
  quelle: Schluesselquelle;
  gewichtSumme: number;
  rows: VerteilungsZeile[];
  /** Ergebnis früherer Jahre, das noch niemandem zugeteilt ist; 0, wenn alle verteilt sind */
  fruehereOffen: Cents;
  gebucht: { am: Date; betrag: Cents; aktuell: boolean } | null;
}

const ERGEBNISKONTEN = ["variabel", "darlehen", "verlust"] as const satisfies readonly Kapitalkonto[];
const LEERER_ANTEIL = (partner: number): Ergebnisanteil => ({ partner, arten: {}, gesamt: 0 });

/** Verteilt ein Ergebnis nach Vertrag und Schlüssel des Jahres; das Zinskapital kommt mit Bilanz von den Konten, sonst aus der Vereinbarung */
async function rechne(year: number, ergebnis: Cents, konten: Kapitalkonten | null, q: Db | Tx) {
  const jahr = wirtschaftsjahrDerFirma(await loadCompany(q), year);
  const liste = await gesellschafterListe(q);
  const gilt = await vertragFuer(year, q);
  // Feste Beträge eines Vertrags enden mit dem Austritt
  const dabei = (partner: number) => liste.some((g) => g.number === partner && beteiligt(g, jahr));
  const vertrag = { ...gilt, vorab: gilt.vorab.filter((v) => gilt.seit === year || dabei(v.partner)) };
  const { quelle, gewichte } = await schluesselFuer(year, liste, jahr, q);
  const rows = liste
    .filter((g) => gewichte.has(g.number) || vertrag.vorab.some((v) => v.partner === g.number) || beteiligt(g, jahr))
    .map((g) => {
      const k = konten?.rows.find((r) => r.gesellschafter.number === g.number);
      const ausstehend = k?.konten.ausstehend?.anfang ?? 0;
      const fest = k ? (k.konten.fest?.anfang ?? 0) + (k.konten.nichtEingefordert?.anfang ?? 0) + ausstehend : einlageAm(g, jahr.von).agreed;
      return {
        g,
        gewicht: gewichte.get(g.number) ?? 0,
        // Ausstehende Einlagen verzinsen nichts: Zinsen gibt es auf gezahltes Kapital
        zinskapital: vertrag.regel.zinsBasis === "fest" || !k ? fest : k.eigenkapital.anfang + ausstehend,
        offenerVerlust: -((k?.konten.verlust?.ende ?? 0) - (k?.konten.verlust?.ergebnis ?? 0)),
      };
    });
  const gewichtSumme = rows.reduce((s, r) => s + r.gewicht, 0);
  const anteile =
    gewichtSumme > 0
      ? verteileErgebnis(
          ergebnis,
          rows.map((r) => ({ partner: r.g.number, gewicht: r.gewicht, zinskapital: r.zinskapital })),
          vertrag.vorab,
          vertrag.regel,
        )
      : rows.map((r) => LEERER_ANTEIL(r.g.number));
  return {
    jahr,
    vertrag,
    quelle,
    gewichtSumme,
    rows: rows.map((r, i) => {
      const anteil = anteile[i] ?? LEERER_ANTEIL(r.g.number);
      return {
        number: r.g.number,
        name: r.g.name,
        rolle: r.g.role,
        gewicht: r.gewicht,
        zinskapital: r.zinskapital,
        anteil,
        ziele: konten ? ergebnisZiele(r.g.role, anteil.gesamt, r.offenerVerlust, vertrag.regel) : {},
      };
    }),
  };
}

/** Jahresüberschuss oder -fehlbetrag laut Büchern, vor der Verteilung */
export async function jahresergebnis(year: number, q: Db | Tx = db): Promise<Cents> {
  const company = await firmaImJahr(year, q);
  const rows = await saldenliste(ledgerRange(wirtschaftsjahrEinstellung(company), year), { aufgeloest: true }, q);
  return abschluss(
    company.kontenrahmen,
    rows.filter((r) => r.kontenrahmen === company.kontenrahmen).map((r) => ({ account: r.account, saldo: r.saldo })),
  ).jahresergebnis;
}

/** Buchungen einer Verteilung des Jahres, die nicht storniert sind */
export async function verteilungsbuchungen(year: number, q: Db | Tx = db) {
  const e = schema.journalEntries;
  return q
    .select({ id: e.id, date: e.date, description: e.description, sourceId: e.sourceId, partner: e.gbrPartnerNumber, createdAt: e.createdAt })
    .from(e)
    .where(
      and(
        eq(e.sourceType, "manuell"),
        inArray(e.sourceId, q.select({ id: profitDistributions.id }).from(profitDistributions).where(eq(profitDistributions.year, year))),
        sql`${e.reversesId} is null and not exists (select 1 from journal_entries s where s.reverses_id = ${e.id})`,
      ),
    )
    .orderBy(asc(e.createdAt));
}

/** Verteilung eines Jahres mit Bilanz, wie sie gebucht ist oder gebucht würde */
export const verteilung = async (year: number, q: Db | Tx = db): Promise<Verteilung> => (await verteilungMitKonten(year, q)).verteilt;

/** Dieselbe Verteilung mit den Kapitalkonten, aus denen sie rechnet */
export async function verteilungMitKonten(year: number, q: Db | Tx = db): Promise<{ verteilt: Verteilung; konten: Kapitalkonten }> {
  const company = await firmaImJahr(year, q);
  if (!isPersonengesellschaft(company.rechtsform)) throw new UserError("Eine Ergebnisverteilung gibt es nur in einer Personengesellschaft.");
  const bilanz = gewinnermittlungImJahr(company, year) === "bilanz";
  if (!bilanz) throw new UserError(`Für ${year} gilt die EÜR; die Anteile stehen dort in der Feststellung.`);
  const ergebnis = await jahresergebnis(year, q);
  const konten = await kapitalkonten(year, q);
  const gerechnet = await rechne(year, ergebnis, konten, q);
  const buchungen = await verteilungsbuchungen(year, q);
  const gebuchtAuf = (number: number, konto: Kapitalkonto) => konten.rows.find((r) => r.gesellschafter.number === number)?.konten[konto]?.ergebnis ?? 0;
  const gebuchtJe = new Map(konten.rows.map((r) => [r.gesellschafter.number, Object.values(r.konten).reduce((s, k) => s + k.ergebnis, 0)]));
  const vortraege = Object.values(ERGEBNISVORTRAG[company.kontenrahmen]);
  const verteilt = {
    year,
    ergebnis,
    bilanz,
    ...gerechnet,
    fruehereOffen: (await offenesAnfangskapital(year, q)).filter((o) => vortraege.includes(o.account)).reduce((s, o) => s + o.betrag, 0),
    gebucht:
      buchungen.length > 0
        ? {
            am: buchungen[0]!.createdAt,
            betrag: [...gebuchtJe.values()].reduce((s, b) => s + b, 0),
            // Je Konto: Ein anderes Zielkonto im Vertrag oder ein Verlust, der erst später gebucht wurde, zählt auch
            aktuell: gerechnet.rows.every(
              (r) => (gebuchtJe.get(r.number) ?? 0) === r.anteil.gesamt && ERGEBNISKONTEN.every((k) => gebuchtAuf(r.number, k) === (r.ziele[k] ?? 0)),
            ),
          }
        : null,
  };
  return { verteilt, konten };
}

/** Verteilung des Gewinns laut EÜR; ohne Bilanz gibt es keine Kapitalkonten, gebucht wird nichts */
export async function verteilungOhneBilanz(year: number, gewinn: Cents, q: Db | Tx = db): Promise<Verteilung> {
  return { year, ergebnis: gewinn, bilanz: false, ...(await rechne(year, gewinn, null, q)), fruehereOffen: 0, gebucht: null };
}

/** Schlüssel eines Jahres mit Bilanz, auch solange die Verteilung noch nicht gebucht ist; mit EÜR leer, dort zählt nur der gespeicherte */
export async function bilanzschluessel(year: number, q: Db | Tx = db): Promise<ReadonlyMap<number, number>> {
  if (gewinnermittlungImJahr(await loadCompany(q), year) !== "bilanz") return new Map();
  return new Map((await verteilung(year, q)).rows.map((r) => [r.number, r.gewicht]));
}

/**
 * Anteile am steuerlichen Gewinn der Gesellschaft, in der Folge von `beteiligte`. Mit Bilanz gilt die Verteilung des
 * Jahresergebnisses; was steuerlich dazukommt oder wegfällt (nicht abziehbare Ausgaben, Gewerbesteuer), folgt dem Schlüssel.
 */
export async function gesamthandsanteile(
  year: number,
  gewinn: Cents,
  beteiligte: readonly { number: number; gewicht: number | null }[],
  q: Db | Tx = db,
): Promise<Cents[]> {
  const gewichte = beteiligte.map((b) => b.gewicht ?? 0);
  if (gewinnermittlungImJahr(await loadCompany(q), year) === "bilanz") {
    const { rows, ergebnis } = await verteilung(year, q);
    const steuerlich = gewinnanteile(gewinn - ergebnis, gewichte);
    return beteiligte.map((b, i) => (rows.find((r) => r.number === b.number)?.anteil.gesamt ?? 0) + (steuerlich[i] ?? 0));
  }
  const { vorab, regel } = await vertragFuer(year, q);
  if (vorab.length === 0 && regel.zins === 0) return gewinnanteile(gewinn, gewichte);
  const { rows } = await rechne(year, gewinn, null, q);
  return beteiligte.map((b) => rows.find((r) => r.number === b.number)?.anteil.gesamt ?? 0);
}

export async function verteilungSpeichern(actor: string, input: z.input<typeof verteilungSchema>): Promise<void> {
  const parsed = verteilungSchema.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "Verteilung ungültig.");
  const { year, regel, vorab, schluessel } = parsed.data;
  await withActor(actor, async (tx) => {
    if (!isPersonengesellschaft((await loadCompany(tx)).rechtsform)) throw new UserError("Eine Ergebnisverteilung gibt es nur in einer Personengesellschaft.");
    await schreibeGbrShares(tx, year, schluessel);
    const werte = {
      interest: regel.zins,
      interestBasis: regel.zinsBasis,
      onlyFromProfit: regel.nurAusGewinn,
      generalAccount: regel.gewinnVollhafter,
      limitedAccount: regel.gewinnTeilhafter,
      lossAccount: regel.verlustkonto,
    };
    await tx
      .insert(profitRules)
      .values({ year, ...werte })
      .onConflictDoUpdate({ target: profitRules.year, set: { ...werte, updatedAt: sql`now()` } });
    await tx.delete(profitAdvances).where(eq(profitAdvances.year, year));
    if (vorab.length > 0) await tx.insert(profitAdvances).values(vorab.map((v) => ({ year, partnerNumber: v.partner, kind: v.art, amount: v.betrag })));
  });
}
