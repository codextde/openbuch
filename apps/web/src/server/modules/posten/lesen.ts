import {
  type Cents,
  POSTEN_ARTEN,
  postenAbgleich,
  postenAuffaellig,
  postenKonto,
  postenRechtshinweise,
  postenZinsen,
  postenZumStichtag,
  type Kontenrahmen,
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
}

async function mitStand(bis?: string): Promise<{ p: Posten; stand: Postenstand }[]> {
  const [zeilen, staende] = await Promise.all([
    db.select().from(posten).orderBy(asc(posten.beginn), asc(posten.bezeichnung)),
    postenBestaende(db, bis ? { bis } : {}),
  ]);
  return zeilen.filter((p) => postenSichtbar(p.art)).map((p) => ({ p, stand: staende.get(p.id) ?? LEERER_STAND }));
}

/** Offene Posten und solche, auf die noch nichts gebucht ist; ausgeglichene fehlen, bis auf Darlehen mit Zinsen */
export async function postenZurWahl(): Promise<PostenZurWahl[]> {
  return (await mitStand())
    .filter(({ p, stand }) => stand.bestand !== 0 || (stand.bewegungen === 0 && p.art !== "reisekosten"))
    .map(({ p, stand }) => ({ id: p.id, art: p.art, bezeichnung: p.bezeichnung, partner: p.partner, betrag: p.betrag, bestand: stand.bestand }));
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

export async function postenDetail(id: string, heute: string) {
  const [p] = await db.select().from(posten).where(eq(posten.id, id));
  if (!p || p.art === "reisekosten") return null;
  const [bewegungen, dateien, { kontenrahmen }] = await Promise.all([postenBewegungenVon(id), postenDateienVon(id), loadCompany()]);
  const bestand = bewegungen.reduce((s, b) => s + (b.teil === "kapital" ? b.betrag : 0), 0);
  const aufgehoben = new Set(bewegungen.filter((b) => b.gegen).map((b) => b.id));
  return {
    posten: p,
    konto: postenKonto(p, kontenrahmen),
    bestand,
    zinsen: bewegungen.reduce((s, b) => s + (b.teil === "zins" ? b.betrag : 0), 0),
    bewegungen: bewegungen.toReversed().map((b) => ({ ...b, stornierbar: b.quelle === "buchung" && !b.gegen && !aufgehoben.has(b.id) })),
    dateien,
    auffaellig: postenAuffaellig({ ...p, bestand }, heute),
    rechtshinweise: postenRechtshinweise(p.art),
  };
}

/** Vorschlag für die Zinsen eines Zeitraums, taggenau auf den Bestand jedes Tages; null ohne Zinssatz */
export async function zinsvorschlag(id: string, von: string, bis: string): Promise<Cents | null> {
  const [p] = await db.select().from(posten).where(eq(posten.id, id));
  if (!p?.zinssatz || !POSTEN_ARTEN[p.art].zinsen || bis < von) return null;
  const kapital = (await postenBewegungenVon(id)).filter((b) => b.teil === "kapital");
  return postenZinsen(kapital, p.zinssatz, von, bis);
}

/** Was am Bilanzstichtag an den Posten auffällt und wo sie nicht zu den Salden passen */
export async function postenHinweiseAm(stichtag: string, salden: ReadonlyMap<string, Cents>, kontenrahmen: Kontenrahmen): Promise<string[]> {
  const offen = (await mitStand(stichtag)).filter(({ p }) => p.art !== "reisekosten").map(({ p, stand }) => ({ ...p, bestand: stand.bestand }));
  return [...postenZumStichtag(offen, stichtag), ...postenAbgleich(offen, salden, kontenrahmen, stichtag)];
}
