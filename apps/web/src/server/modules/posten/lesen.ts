import {
  type Cents,
  POSTEN_ARTEN,
  postenAbgleich,
  postenArtenFuer,
  postenAuffaellig,
  postenKonto,
  postenRechtshinweise,
  postenZinsen,
  postenZumStichtag,
  type Kontenrahmen,
  gewinnermittlungAmTag,
  vorgaengeFuer,
} from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { LEERER_STAND, postenBestaende, postenBewegungenVon, type Postenstand } from "./bestand.ts";
import { type Posten, postenSichtbar } from "./buchung.ts";
import { postenDateienVon } from "./dateien.ts";

/* Sonstige Posten lesen: Liste, ein Posten mit seinen Bewegungen, die Auswahl im Bankabgleich, der Blick zum Stichtag */

/** Ein Posten, auf den sich eine Zahlung buchen lässt */
export interface PostenZurWahl {
  id: string;
  art: Posten["art"];
  bezeichnung: string;
  partner: string;
  /** Vereinbarter Betrag, solange noch nichts gebucht ist */
  betrag: Cents | null;
  /** Positiv: der Betrieb schuldet; negativ: er bekommt */
  bestand: Cents;
  /** Schon geflossen; so viel kann bei einer Reise von der Bank zurückkommen */
  ausgezahlt: Cents;
}

async function mitStand(bis?: string): Promise<{ p: Posten; stand: Postenstand }[]> {
  const [zeilen, staende] = await Promise.all([
    db.select().from(posten).orderBy(asc(posten.beginn), asc(posten.bezeichnung)),
    postenBestaende(db, bis ? { bis } : {}),
  ]);
  return zeilen.filter((p) => postenSichtbar(p.art)).map((p) => ({ p, stand: staende.get(p.id) ?? LEERER_STAND }));
}

/** Offene Posten und solche, auf die noch nichts gebucht ist; ausgeglichene fehlen, bis auf bezahlte Reisen: Deren Überweisung kann zurückkommen */
export async function postenZurWahl(): Promise<PostenZurWahl[]> {
  return (await mitStand())
    .filter(({ p, stand }) => stand.bestand !== 0 || (p.art === "reisekosten" ? stand.ausgezahlt > 0 : stand.bewegungen === 0))
    .map(({ p, stand: { bestand, ausgezahlt } }) => ({
      ...{ id: p.id, art: p.art, bezeichnung: p.bezeichnung, partner: p.partner, betrag: p.betrag },
      ...{ bestand, ausgezahlt },
    }));
}

/** Alle Posten außer Reisekosten, offene zuerst; `auffaellig` nennt, was geklärt sein will */
export async function postenListe(heute: string) {
  const zeilen = (await mitStand())
    .filter(({ p }) => p.art !== "reisekosten")
    .map(({ p, stand }) => ({
      ...{ id: p.id, art: p.art, bezeichnung: p.bezeichnung, partner: p.partner, beginn: p.beginn, ende: p.ende, betrag: p.betrag },
      ...{ bestand: stand.bestand, bewegungen: stand.bewegungen, letzte: stand.letzte },
      auffaellig: postenAuffaellig({ ...p, bestand: stand.bestand }, heute),
    }));
  const offen = (z: (typeof zeilen)[number]) => z.bestand !== 0 || z.bewegungen === 0;
  return [...zeilen.filter(offen), ...zeilen.filter((z) => !offen(z))];
}

/** Welche Arten sich heute anlegen lassen */
export async function postenArten(heute: string) {
  const firma = await loadCompany();
  return postenArtenFuer(firma.rechtsform, gewinnermittlungAmTag(firma, heute) === "bilanz");
}

export async function postenDetail(id: string, heute: string) {
  const [p] = await db.select().from(posten).where(eq(posten.id, id));
  if (!p || p.art === "reisekosten") return null;
  const [bewegungen, dateien, firma] = await Promise.all([postenBewegungenVon(id), postenDateienVon(id), loadCompany()]);
  const bestand = bewegungen.reduce((s, b) => s + (b.teil === "kapital" ? b.betrag : 0), 0);
  const aufgehoben = new Set(bewegungen.filter((b) => b.gegen).map((b) => b.id));
  return {
    posten: p,
    konto: postenKonto(p, firma.kontenrahmen),
    vorgaenge: vorgaengeFuer(p.art, gewinnermittlungAmTag(firma, heute) === "bilanz"),
    bestand,
    zinsen: bewegungen.reduce((s, b) => s + (b.teil === "zins" ? b.betrag : 0), 0),
    bewegungen: bewegungen.toReversed().map((b) => ({ ...b, stornierbar: b.quelle === "buchung" && !b.gegen && !aufgehoben.has(b.id) })),
    dateien,
    auffaellig: postenAuffaellig({ ...p, bestand }, heute),
    rechtshinweise: postenRechtshinweise(p.art),
  };
}

/**
 * Vorschlag für die Zinsen eines Zeitraums, taggenau auf den Bestand jedes Tages; null ohne Zinssatz. `gebucht` ist davon schon gezahlt oder
 * zugeschrieben: Eine Buchung ohne Geld am Darlehen sind immer Zinsen (POSTEN_VORGAENGE)
 */
export async function zinsvorschlag(id: string, von: string, bis: string): Promise<{ zinsen: Cents; gebucht: Cents } | null> {
  const [p] = await db.select().from(posten).where(eq(posten.id, id));
  if (!p?.zinssatz || !POSTEN_ARTEN[p.art].zinsen || bis < von) return null;
  const bewegungen = await postenBewegungenVon(id);
  const schuld = POSTEN_ARTEN[p.art].seite === "verbindlichkeit" ? 1 : -1;
  const gebucht = bewegungen
    .filter((b) => b.datum >= von && b.datum <= bis && (b.teil === "zins" || b.quelle === "buchung"))
    .reduce((s, b) => s + (b.teil === "zins" ? -schuld : schuld) * b.betrag, 0);
  const kapital = bewegungen.filter((b) => b.teil === "kapital");
  return { zinsen: postenZinsen(kapital, p.zinssatz, von, bis), gebucht };
}

/** Zum Bilanzstichtag: Gesellschafterdarlehen für die Restlaufzeiten, und was an den Posten auffällt oder nicht zu den Salden passt */
export async function postenZumAbschluss(stichtag: string, kontenrahmen: Kontenrahmen) {
  const offen = (await mitStand(stichtag)).filter(({ p }) => p.art !== "reisekosten").map(({ p, stand }) => ({ ...p, bestand: stand.bestand }));
  return {
    gesellschafterdarlehen: offen
      .filter((p) => p.art === "gesellschafterdarlehen")
      .map((p) => ({ account: postenKonto(p, kontenrahmen), name: p.bezeichnung, bestand: p.bestand })),
    hinweise: (salden: ReadonlyMap<string, Cents>) => [...postenZumStichtag(offen, stichtag), ...postenAbgleich(offen, salden, kontenrahmen, stichtag)],
  };
}
