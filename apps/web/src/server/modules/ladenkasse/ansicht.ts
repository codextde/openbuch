import {
  type Cents,
  isEinzelunternehmen,
  type KassenBewegung,
  kassenbelegV1Problem,
  kassenBewegungen,
  type KassenSteuer,
  type Millis,
  type VerkaufsSteuer,
  verkaufsSteuern,
} from "@haben/core";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { articleExtras, artikelspalten } from "../../db/openbuch/artikel.ts";
import { ladenkasseBons, ladenkasseBonZahlungen, ladenkassen, ladenkasseTasten, ladenkasseTse, ladenkasseVorgaenge } from "../../db/openbuch/ladenkasse.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { kleinunternehmerAm, steuerProblem } from "./ablauf/kassentag.ts";
import {
  allePositionen,
  bargeldJetzt,
  type KasseRow,
  ladeVorgang,
  ladeZahlversuch,
  offenerAusfall,
  offenerTag,
  offenerVorgang,
  type VorgangRow,
} from "./ablauf/lesen.ts";
import { artikelWare } from "./ablauf/verkauf.ts";
import { testkasseProblem } from "./ablauf/vorgang.ts";
import { einrichtungsProblem } from "./einrichten.ts";
import { geltendeKartenzahlung, geraetDerKasse } from "./karte/lesen.ts";

/* Was die Seiten der Ladenkasse zeigen: der laufende Verkauf, die Waren und der Stand der Kasse */

export interface VerkaufZeile {
  id: string;
  text: string;
  menge: Millis;
  einheit: string;
  einzelpreis: Cents;
  betrag: Cents;
  steuer: KassenSteuer;
}

export interface LaufenderVerkauf {
  id: string;
  nummer: number;
  /** Womit er endet, solange sein Beleg noch fehlt, etwa nach einem Absturz: bezahlt oder abgebrochen. null, solange er läuft */
  ende: "beleg" | "abbruch" | null;
  /** Zahlung am Kartengerät, die läuft oder der nur noch der Beleg fehlt */
  kartenzahlung: string | null;
  zeilen: VerkaufZeile[];
}

async function verkaufAus(vorgang: VorgangRow): Promise<LaufenderVerkauf> {
  const zeilen = (await allePositionen(vorgang.id)).filter((p) => p.gestrichenAm === null);
  return {
    id: vorgang.id,
    nummer: vorgang.nummer,
    ende: (await ladeZahlversuch(vorgang.id))?.ergebnis ?? null,
    kartenzahlung: (await geltendeKartenzahlung(vorgang.id))?.id ?? null,
    zeilen: zeilen.map(({ id, text, menge, einheit, einzelpreis, betrag, steuer }) => ({ id, text, menge, einheit, einzelpreis, betrag, steuer })),
  };
}

export const laufenderVerkauf = async (vorgangId: string): Promise<LaufenderVerkauf> => verkaufAus((await ladeVorgang(vorgangId))!);

/** Kassen, an denen sich verkaufen lässt */
export const kassenWahl = () =>
  db
    .select({ id: ladenkassen.id, name: ladenkassen.name, umgebung: ladenkasseTse.umgebung })
    .from(ladenkassen)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .where(isNull(ladenkassen.ausserBetriebAm))
    .orderBy(asc(ladenkassen.createdAt));

async function letzterBeleg(kasseId: string) {
  const [row] = await db
    .select({
      id: ladenkasseVorgaenge.id,
      nummer: ladenkasseVorgaenge.nummer,
      summe: ladenkasseBons.summe,
      gegeben: ladenkasseBons.gegeben,
      zahlart: ladenkasseBonZahlungen.art,
    })
    .from(ladenkasseVorgaenge)
    .innerJoin(ladenkasseBons, and(eq(ladenkasseBons.vorgangId, ladenkasseVorgaenge.id), eq(ladenkasseBons.ergebnis, "beleg")))
    .leftJoin(ladenkasseBonZahlungen, eq(ladenkasseBonZahlungen.vorgangId, ladenkasseVorgaenge.id))
    .where(eq(ladenkasseVorgaenge.kasseId, kasseId))
    .orderBy(desc(ladenkasseVorgaenge.nummer))
    .limit(1);
  return row ?? null;
}

export interface KassenStand {
  id: string;
  name: string;
  test: boolean;
  heute: string;
  /** Name des Geräts, an das die Kasse den Betrag schickt; null = der Kassierer tippt ihn selbst ein */
  kartengeraet: string | null;
  /** Warum gerade nicht verkauft werden kann */
  problem: string | null;
  ausfall: { beginn: Date; grund: string } | null;
  tag: { tag: string; zNummer: number; vonHeute: boolean } | null;
  bargeld: Cents;
  verkauf: LaufenderVerkauf | null;
  letzter: Awaited<ReturnType<typeof letzterBeleg>>;
  steuern: VerkaufsSteuer[];
  bewegungen: KassenBewegung[];
}

export async function kassenStand(kasse: KasseRow, umgebung: string | null, jetzt = new Date()): Promise<KassenStand> {
  const heute = today(jetzt);
  const [tag, offen, ausfall, letzter, bargeld, firma, klein, problem, karte] = await Promise.all([
    offenerTag(kasse.id),
    offenerVorgang(kasse.id),
    offenerAusfall(kasse.tseId),
    letzterBeleg(kasse.id),
    bargeldJetzt(kasse.id),
    loadCompany(),
    kleinunternehmerAm(heute),
    einrichtungsProblem(),
    geraetDerKasse(kasse.id),
  ]);
  return {
    id: kasse.id,
    name: kasse.name,
    test: umgebung !== "echt",
    heute,
    kartengeraet: karte?.name ?? null,
    problem: problem ?? kassenbelegV1Problem(heute) ?? (await testkasseProblem(umgebung)) ?? (tag && !offen ? await steuerProblem(tag, heute) : null),
    ausfall: ausfall ? { beginn: ausfall.beginn, grund: ausfall.grund } : null,
    tag: tag ? { tag: tag.tag, zNummer: tag.zNummer, vonHeute: tag.tag === heute } : null,
    bargeld,
    // Eine Bewegung oder ein Storno ohne Beleg vollendet der nächste Vorgang oder der Zeitplan; auf den Bildschirm gehört nur ein Verkauf
    verkauf: offen?.art === "verkauf" ? await verkaufAus(offen) : null,
    letzter,
    steuern: verkaufsSteuern(klein),
    bewegungen: kassenBewegungen(isEinzelunternehmen(firma.rechtsform)),
  };
}

export interface KassenArtikel {
  id: string;
  nummer: string;
  gtin: string;
  text: string;
  preis: Cents;
  steuer: VerkaufsSteuer;
  /** Platz unter den Tasten; null = nur über Suche und Scanner */
  taste: number | null;
}

/** Ohne eigene Tasten zeigt die Kasse die ersten Artikel der Liste */
const OHNE_TASTEN = 24;

/** Artikel, die sich an der Kasse verkaufen lassen, mit ihrem Preis dort. Was sie nicht verkaufen kann, fehlt */
export async function kassenArtikel(): Promise<KassenArtikel[]> {
  const a = schema.articles;
  const klein = await kleinunternehmerAm(today());
  const rows = await db
    .select({ artikel: artikelspalten, taste: ladenkasseTasten.position })
    .from(a)
    .leftJoin(ladenkasseTasten, eq(ladenkasseTasten.articleId, a.id))
    .where(isNull(a.archivedAt))
    .orderBy(asc(a.description), asc(a.number));
  const waren = rows.flatMap(({ artikel, taste }): KassenArtikel[] => {
    try {
      const { einzelpreis, steuer } = artikelWare(artikel, klein);
      return [{ id: artikel.id, nummer: artikel.number, gtin: artikel.gtin, text: artikel.description, preis: einzelpreis, steuer, taste }];
    } catch {
      return [];
    }
  });
  return waren.some((w) => w.taste !== null) ? waren : waren.map((w, i) => ({ ...w, taste: i < OHNE_TASTEN ? i : null }));
}

/** Ob es auf die Angabe ankommt, warum ein Artikel 0 % hat: nur mit einer Kasse und nur, wenn die Firma Umsatzsteuer berechnet */
export const brauchtNullsteuer = async (): Promise<boolean> => (await kassenWahl()).length > 0 && !(await kleinunternehmerAm(today()));

/** Artikel mit 0 %, an denen noch steht, was das heißt: Nullsteuersatz oder Steuerbefreiung. Die Kasse verkauft sie nicht */
export async function artikelOhneNullsteuer(): Promise<{ id: string; text: string }[]> {
  if (await kleinunternehmerAm(today())) return [];
  const a = schema.articles;
  return db
    .select({ id: a.id, text: a.description })
    .from(a)
    .where(and(isNull(a.archivedAt), eq(a.taxRate, 0), isNull(articleExtras.zeroTax)))
    .orderBy(asc(a.description), asc(a.number));
}

/** Legt fest, welche Artikel eine Taste haben, in dieser Reihenfolge */
export async function setzeTasten(actor: string, artikelIds: readonly string[]): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.delete(ladenkasseTasten);
    const einmal = [...new Set(artikelIds)];
    if (einmal.length > 0) await tx.insert(ladenkasseTasten).values(einmal.map((articleId, position) => ({ articleId, position })));
  });
}
