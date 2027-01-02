import { type BasisPoints, convertUnitPrice, inCents, inMillis, KASSEN_STEUER_KEYS, kassenSteuerFuer, kompakteGtin, verkaufsSteuern } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { type Article, articleExtras, artikelspalten } from "../../../db/openbuch/artikel.ts";
import { ladenkassePositionen, ladenkasseStreichungen, ladenkasseTage } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { geltendeKartenzahlung, geraetDerKasse, pruefeOhneKarte } from "../karte/lesen.ts";
import { schliesseVortag } from "./abschluss.ts";
import { merkeZahlversuch, vollende } from "./beleg-schreiben.ts";
import { setzeFort, verkaufBeendet } from "./fortsetzen.ts";
import {
  type Bediener,
  geltendePositionen,
  ladeKasse,
  ladeVorgang,
  ladeZahlversuch,
  type PositionRow,
  type SchrittRow,
  sperreKasse,
  type TagRow,
  type VorgangRow,
  type ZahlversuchRow,
} from "./lesen.ts";
import { inReihe } from "./reihe.ts";
import { signiereStart, verlangeAnnahme } from "./signieren.ts";
import { beginneVorgang, schreibePositionen, type Ware } from "./vorgang.ts";

/*
 * Verkaufen. Jede Zeile geht sofort an den Server; mit der ersten beginnt der Vorgang, auch bei der TSE (§ 2 KassenSichV).
 * Kennungen für Vorgang und Zeilen kommen vom Bildschirm: Ein zweites Mal geschickt ändert sich nichts.
 */

const position = z.object({
  id: z.uuid(),
  menge: inMillis(z.number().int().min(1).max(9_999_000))
    .refine((m) => m % 1000 === 0, "Die Kasse rechnet nur mit ganzen Stück.")
    .default(1000),
  was: z.discriminatedUnion("art", [
    z.object({ art: z.literal("artikel"), artikelId: z.uuid() }),
    z.object({ art: z.literal("code"), code: z.string().trim().min(1).max(60) }),
    z.object({
      art: z.literal("frei"),
      text: z.string().trim().min(1, "Was verkaufst du? Der Beleg braucht eine Bezeichnung.").max(120),
      betrag: inCents(z.number().int().min(1, "Betrag fehlt").max(10_000_000, "Höchstens 100.000 € je Zeile.")),
      steuer: z.enum(KASSEN_STEUER_KEYS),
    }),
  ]),
});

export const erfassenSchema = z.object({ kasseId: z.uuid(), vorgangId: z.uuid(), position });
export type ErfassenInput = z.input<typeof erfassenSchema>;

/** Preis und Steuer eines Artikels, wie ihn die Kasse verkauft: brutto je Stück */
export function artikelWare(artikel: Article, kleinunternehmer: boolean): Ware {
  const steuer = kassenSteuerFuer(artikel.taxRate, artikel.zeroTax, kleinunternehmer);
  if (!steuer && artikel.taxRate === 0)
    throw new LadenkasseError(
      `„${artikel.description}“ hat 0 % Umsatzsteuer. Gib beim Artikel an, ob das der Nullsteuersatz oder eine Steuerbefreiung ist, dann verkauft ihn die Kasse.`,
    );
  if (!steuer) throw new LadenkasseError(`„${artikel.description}“ hat einen Steuersatz, den die Kasse nicht kennt.`);
  // Als Kleinunternehmer ist der Preis der Preis, im Artikel steht dann keine Steuer darauf
  const satz: BasisPoints = kleinunternehmer ? 0 : artikel.taxRate;
  const { unitPrice } = convertUnitPrice(artikel, satz, artikel.priceIncludesTax ? "brutto" : "netto", "brutto");
  if (unitPrice < 0)
    throw new LadenkasseError(`„${artikel.description}“ hat einen negativen Preis. Rabatt und Rücknahme gehen an der Kasse nur als Storno eines Belegs.`);
  return {
    artikelId: artikel.id,
    artikelnummer: artikel.number,
    gtin: artikel.gtin,
    text: artikel.description,
    einheit: artikel.unit,
    einzelpreis: unitPrice,
    steuer,
  };
}

async function findeArtikel(tx: Tx, was: { artikelId: string } | { code: string }): Promise<Article> {
  const a = schema.articles;
  const aktiv = isNull(a.archivedAt);
  if ("artikelId" in was) {
    const [row] = await tx
      .select(artikelspalten)
      .from(a)
      .where(and(eq(a.id, was.artikelId), aktiv));
    if (!row) throw new LadenkasseError("Diesen Artikel gibt es nicht mehr.");
    return row;
  }
  // Erst der Strichcode, dann die eigene Artikelnummer: Etiketten aus dem eigenen Drucker tragen oft nur sie. Scanner
  // liefern eine UPC mal mit und mal ohne führende Null
  const ziffern = ohneNullen(was.code);
  const gleicherCode = sql`${articleExtras.gtin} <> '' and ltrim(${articleExtras.gtin}, '0') = ${ziffern}`;
  const nachGtin = /^\d{7,14}$/.test(ziffern) ? await tx.select(artikelspalten).from(a).where(and(gleicherCode, aktiv)).limit(2) : [];
  const treffer =
    nachGtin.length > 0
      ? nachGtin
      : await tx
          .select(artikelspalten)
          .from(a)
          .where(and(eq(a.number, was.code), aktiv))
          .limit(2);
  if (treffer.length === 0) throw new LadenkasseError(`Zu „${was.code}“ gibt es keinen Artikel.`);
  if (treffer.length > 1) throw new LadenkasseError(`„${was.code}“ steht an mehreren Artikeln. Wähle ihn aus der Liste.`);
  return treffer[0]!;
}

async function wareVon(tx: Tx, was: z.output<typeof position>["was"], tag: TagRow): Promise<Ware> {
  const { kleinunternehmer } = tag.stammdaten;
  if (was.art !== "frei") return artikelWare(await findeArtikel(tx, was), kleinunternehmer);
  const steuer = verkaufsSteuern(kleinunternehmer).find((s) => s === was.steuer);
  if (!steuer) throw new LadenkasseError("Diese Steuer passt nicht zu deiner Firma. Lade die Seite neu.");
  return { artikelId: null, artikelnummer: "", gtin: "", text: was.text, einheit: "Stk.", einzelpreis: was.betrag, steuer };
}

/** Der Kunde wartet nicht auf die TSE: Ihr Beginn läuft im Hintergrund, und das Bezahlen wartet darauf */
function beginneBeiTse(actor: string, vorgang: VorgangRow, jetzt: Date): void {
  inReihe(vorgang.kasseId, async () => signiereStart({ actor, ...(await ladeKasse(vorgang.kasseId)), vorgang, jetzt })).catch((error: unknown) =>
    // Was die TSE sagt, ist schon festgehalten. Alles andere meldet das Bezahlen, es beginnt den Vorgang dann noch einmal
    console.warn("Ladenkasse: Beginn bei der TSE", error instanceof Error ? error.message : error),
  );
}

/**
 * Ein Verkauf von gestern, an dem niemand mehr arbeitet, endet hier als Abbruch, auch ohne den Zeitplan: Sonst käme noch Tage
 * später Ware auf einen alten Kassentag
 */
export async function beendeLiegengelassenen(vorgangId: string, jetzt: Date): Promise<void> {
  const vorgang = await ladeVorgang(vorgangId);
  // Ist die Karte belastet oder die Zahlung unklar, entscheidet das Kartengerät
  if (vorgang && !(await geltendeKartenzahlung(vorgangId))) await schliesseVortag(vorgang.kasseId, jetzt);
}

/** Ein unbezahlter Verkauf geht weiter, wo er begonnen hat, auch nach Mitternacht; ein beendeter sagt, was aus ihm wurde */
async function laufenderTag(tx: Tx, vorgang: VorgangRow, kasseId: string): Promise<TagRow> {
  if (vorgang.kasseId !== kasseId || vorgang.art !== "verkauf") throw new LadenkasseError("Diesen Verkauf gibt es an dieser Kasse nicht.");
  const versuch = await ladeZahlversuch(vorgang.id, tx);
  if (versuch) throw verkaufBeendet(vorgang, versuch);
  const [tag] = await tx.select().from(ladenkasseTage).where(eq(ladenkasseTage.id, vorgang.tagId));
  return tag!;
}

const ohneNullen = (code: string) => kompakteGtin(code).replace(/^0+/, "");

/** Ob diese Zeile aus derselben Anfrage entstand. Der Preis des Artikels zählt nicht dazu, er kann sich seitdem geändert haben */
function gleicheZeile(zeile: PositionRow, vorgangId: string, { menge, was }: z.output<typeof position>): boolean {
  if (zeile.vorgangId !== vorgangId || zeile.menge !== menge) return false;
  if (was.art === "artikel") return zeile.artikelId === was.artikelId;
  if (was.art === "code") return zeile.artikelnummer === was.code || (zeile.gtin !== "" && ohneNullen(zeile.gtin) === ohneNullen(was.code));
  return zeile.artikelId === null && zeile.text === was.text && zeile.einzelpreis === was.betrag && zeile.steuer === was.steuer;
}

const andereZeile = () => new LadenkasseError("Diese Zeile ist schon anders erfasst, deine Änderung steht nicht im Verkauf. Lade die Seite neu.");

const ladePosition = async (tx: Tx, id: string): Promise<PositionRow | undefined> =>
  (await tx.select().from(ladenkassePositionen).where(eq(ladenkassePositionen.id, id)))[0];

export async function erfasse(bediener: Bediener, input: ErfassenInput, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const { kasseId, vorgangId, position: p } = erfassenSchema.parse(input);
  if (await ladeVorgang(vorgangId)) await beendeLiegengelassenen(vorgangId, jetzt);
  else {
    await setzeFort(bediener, kasseId, jetzt);
    await schliesseVortag(kasseId, jetzt);
  }
  const neu = await withActor(bediener.id, async (tx) => {
    await sperreKasse(tx, kasseId);
    const schonDa = await ladePosition(tx, p.id);
    if (schonDa && !gleicheZeile(schonDa, vorgangId, p)) throw andereZeile();
    if (schonDa) return null;
    const laufend = await ladeVorgang(vorgangId, tx);
    const tagDavor = laufend && (await laufenderTag(tx, laufend, kasseId));
    await pruefeOhneKarte(tx, vorgangId);
    const begonnen = laufend ? null : await beginneVorgang(tx, bediener, kasseId, { id: vorgangId, art: "verkauf" }, jetzt);
    const ware = await wareVon(tx, p.was, tagDavor ?? begonnen!.tag);
    const betrag = (p.menge / 1000) * ware.einzelpreis;
    await schreibePositionen(tx, vorgangId, [{ ...ware, id: p.id, menge: p.menge, betrag, gvTyp: "Umsatz", gvName: "" }], jetzt);
    return begonnen?.vorgang ?? null;
  });
  if (neu) beginneBeiTse(bediener.id, neu, jetzt);
  return { vorgangId };
}

/** Zeilen eines laufenden Verkaufs, die noch gelten; nach dem Bezahlen ändert sich an ihnen nichts mehr */
async function offeneZeilen(tx: Tx, vorgangId: string, positionIds: readonly string[]): Promise<PositionRow[]> {
  const vorgang = await ladeVorgang(vorgangId, tx);
  if (vorgang?.art !== "verkauf") throw new LadenkasseError("Diesen Verkauf gibt es nicht.");
  await sperreKasse(tx, vorgang.kasseId);
  const versuch = await ladeZahlversuch(vorgangId, tx);
  if (versuch) throw verkaufBeendet(vorgang, versuch);
  await pruefeOhneKarte(tx, vorgangId);
  return (await geltendePositionen(vorgangId, tx)).filter((p) => positionIds.includes(p.id));
}

const positionIds = z.array(z.uuid()).min(1).max(500);
export const streichenSchema = z.object({ vorgangId: z.uuid(), positionIds });

/** Streicht Zeilen vor dem Bezahlen; sie bleiben als gestrichen gespeichert */
export async function streiche(actor: string, input: z.input<typeof streichenSchema>, jetzt = new Date()): Promise<void> {
  const { vorgangId, positionIds: ids } = streichenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const weg = await offeneZeilen(tx, vorgangId, ids);
    if (weg.length > 0) await tx.insert(ladenkasseStreichungen).values(weg.map(({ id }) => ({ positionId: id, gestrichenAm: jetzt, createdBy: actor })));
  });
}

export const mengeSchema = z.object({
  vorgangId: z.uuid(),
  /** Zeilen derselben Ware, die der Bildschirm als eine zeigt */
  positionIds,
  menge: z.number().int().min(1).max(9_999),
  /** Kennung der Zeile, die an ihre Stelle tritt */
  neueId: z.uuid(),
});

/** Ändert die Menge einer Ware: Die alten Zeilen sind gestrichen, eine neue mit demselben Preis tritt an ihre Stelle */
export async function aendereMenge(actor: string, input: z.input<typeof mengeSchema>, jetzt = new Date()): Promise<void> {
  const { vorgangId, positionIds: ids, menge, neueId } = mengeSchema.parse(input);
  await beendeLiegengelassenen(vorgangId, jetzt);
  await withActor(actor, async (tx) => {
    const alte = await offeneZeilen(tx, vorgangId, ids);
    const [erste] = alte;
    const schonDa = await ladePosition(tx, neueId);
    if (schonDa && (schonDa.vorgangId !== vorgangId || schonDa.menge !== menge * 1000 || erste)) throw andereZeile();
    // Schon geändert: Die Anfrage kam ein zweites Mal, oder ein anderes Gerät war schneller. Der Bildschirm zeigt danach, was gilt
    if (!erste) return;
    const gleich = alte.every(
      (p) => p.artikelId === erste.artikelId && p.text === erste.text && p.einzelpreis === erste.einzelpreis && p.steuer === erste.steuer,
    );
    if (!gleich) throw new LadenkasseError("Diese Zeilen gehören nicht zu derselben Ware. Lade die Seite neu.");
    await tx.insert(ladenkasseStreichungen).values(alte.map(({ id }) => ({ positionId: id, gestrichenAm: jetzt, createdBy: actor })));
    const { artikelId, artikelnummer, gtin, text, einheit, einzelpreis, steuer, gvTyp, gvName } = erste;
    const ware = { artikelId, artikelnummer, gtin, text, einheit, einzelpreis, steuer, gvTyp, gvName };
    await schreibePositionen(tx, vorgangId, [{ ...ware, id: neueId, menge: menge * 1000, betrag: menge * einzelpreis }], jetzt);
  });
}

export const bezahlenSchema = z.object({
  vorgangId: z.uuid(),
  zahlart: z.enum(["bar", "karte"]),
  /** Summe auf dem Bildschirm; weicht sie ab, bezahlt niemand etwas anderes als er sieht */
  summe: inCents(z.number().int().min(0)),
  /** Was der Kunde bar gibt; null = passend */
  gegeben: inCents(z.number().int().min(0).max(100_000_000)).nullable().default(null),
  /** Warum die Karte nicht über das verbundene Gerät lief */
  ohneGeraet: z.string().trim().max(200).default(""),
});

type Bezahlung = z.output<typeof bezahlenSchema>;

/** Dieselbe Zahlung ein zweites Mal geschickt ist still erledigt. Jede andere heißt: Dieses Geld steht noch nirgends */
function pruefeWiederholung(vorgang: VorgangRow, versuch: ZahlversuchRow, { zahlart, summe, gegeben, ohneGeraet }: Bezahlung): void {
  const [zahlung] = versuch.zahlungen;
  const gleich =
    versuch.ergebnis === "beleg" &&
    versuch.summe === summe &&
    (zahlung?.art ?? "Bar") === (zahlart === "bar" ? "Bar" : "Unbar") &&
    (zahlart === "bar" ? versuch.gegeben === gegeben : versuch.ohneGeraet === "" || versuch.ohneGeraet === ohneGeraet);
  if (!gleich) throw verkaufBeendet(vorgang, versuch);
}

/** An einer Kasse mit Kartengerät belastet das Gerät die Karte. Tippt jemand trotzdem nur „Karte“, steht der Grund dabei, und der Inhaber sieht ihn */
async function pruefeKarteOhneGeraet(tx: Tx, vorgang: VorgangRow, grund: string): Promise<string> {
  const [geraet, zahlung] = [await geraetDerKasse(vorgang.kasseId, tx), await geltendeKartenzahlung(vorgang.id, tx)];
  // Läuft am Gerät noch eine Zahlung, lehnt merkeZahlversuch jede andere ab
  if (!geraet || zahlung) return "";
  if (grund.length >= 3) return grund;
  throw new LadenkasseError(`Karten nimmt an dieser Kasse das Gerät „${geraet.name}“. Lief die Zahlung woanders, schreib dazu, warum.`, {
    felder: ["ohneGeraet"],
  });
}

/** Fragt die TSE, bevor jemand kassiert: Nimmt sie den Vorgang nicht an, bleibt der Verkauf offen. Ein Ausfall hält niemanden auf */
export async function beginneVorDemKassieren(actor: string, vorgang: VorgangRow, jetzt: Date): Promise<SchrittRow> {
  const begonnen = await signiereStart({ actor, ...(await ladeKasse(vorgang.kasseId)), vorgang, jetzt });
  verlangeAnnahme(begonnen, "Nimm noch kein Geld an, der Verkauf ist nicht bezahlt.");
  return begonnen;
}

/** Bezahlt den Verkauf und signiert ihn. Dieselbe Zahlung noch einmal geschickt liefert denselben Beleg */
export async function bezahle(actor: string, input: z.input<typeof bezahlenSchema>, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const zahlung = bezahlenSchema.parse(input);
  const { vorgangId, zahlart, summe, gegeben } = zahlung;
  const vorgang = await ladeVorgang(vorgangId);
  if (vorgang?.art !== "verkauf") throw new LadenkasseError("Diesen Verkauf gibt es nicht.");
  await beendeLiegengelassenen(vorgangId, jetzt);
  return inReihe(vorgang.kasseId, async () => {
    const schon = await ladeZahlversuch(vorgangId);
    if (schon) pruefeWiederholung(vorgang, schon, zahlung);
    if (zahlart === "karte" && summe === 0) throw new LadenkasseError("0,00 € lassen sich nicht mit Karte bezahlen.");
    if (zahlart === "bar" && gegeben !== null && gegeben < summe) throw new LadenkasseError("Der Kunde hat weniger gegeben, als er zahlen muss.");
    const begonnen = schon ? undefined : await beginneVorDemKassieren(actor, vorgang, jetzt);
    await withActor(actor, async (tx) => {
      const kasse = await sperreKasse(tx, vorgang.kasseId);
      // Ein zweiter Server kann schneller gewesen sein
      const inzwischen = await ladeZahlversuch(vorgangId, tx);
      if (inzwischen) return pruefeWiederholung(vorgang, inzwischen, zahlung);
      const mit =
        zahlart === "bar" ? ({ art: "Bar", name: "Bar", betrag: summe } as const) : ({ art: "Unbar", name: kasse.kartenanbieter, betrag: summe } as const);
      const ohneGeraet = zahlart === "karte" ? await pruefeKarteOhneGeraet(tx, vorgang, zahlung.ohneGeraet) : "";
      await merkeZahlversuch(tx, actor, vorgang, { ergebnis: "beleg", zahlungen: [mit], gegeben: zahlart === "bar" ? gegeben : null, ohneGeraet }, jetzt);
    });
    await vollende(actor, vorgangId, jetzt, { ...(begonnen ? { begonnen } : {}) });
    return { vorgangId };
  });
}

/** Bricht den laufenden Verkauf ab. Auch das signiert die TSE, und der Vorgang behält seine Nummer */
export async function brichAb(actor: string, vorgangId: string, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const vorgang = await ladeVorgang(vorgangId);
  if (!vorgang) throw new LadenkasseError("Diesen Verkauf gibt es nicht.");
  return inReihe(vorgang.kasseId, async () => {
    await withActor(actor, async (tx) => {
      await sperreKasse(tx, vorgang.kasseId);
      const versuch = await ladeZahlversuch(vorgangId, tx);
      if (versuch?.ergebnis === "beleg") throw verkaufBeendet(vorgang, versuch);
      if (!versuch) await merkeZahlversuch(tx, actor, vorgang, { ergebnis: "abbruch" }, jetzt);
    });
    await vollende(actor, vorgangId, jetzt);
    return { vorgangId };
  });
}
