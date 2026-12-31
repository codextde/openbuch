import { type BasisPoints, type Cents, germanDay, netOf } from "@haben/core";
import type { ShopErstattungTeil, ShopPosition } from "./types.ts";

/* Beträge und Tage, wie Webshops sie liefern */

/** Dezimaltext mit bis zu acht Nachkommastellen in Hunderttausendsteln eines Cents, damit erst die Summe gerundet wird */
const FEIN = 100_000;

function fein(text: string): number {
  const teile = /^(-?)(\d+)(?:\.(\d{0,8}))?$/.exec(text.trim());
  if (!teile) throw new Error(`Betrag „${text.slice(0, 40)}“ nicht lesbar`);
  const wert = Number(teile[2]) * 100 * FEIN + Number((teile[3] ?? "").padEnd(7, "0").slice(0, 7));
  return teile[1] ? -wert : wert;
}

const runden = (wert: number): Cents => Math.sign(wert) * Math.round(Math.abs(wert) / FEIN);

/** Summe von Dezimaltexten in ganzen Cent, einmal gerundet */
export const summeInCent = (...texte: string[]): Cents => runden(texte.reduce((summe, text) => summe + fein(text), 0));

/** Zahl aus JSON als Dezimaltext; `String` schriebe sehr kleine Beträge mit Exponent */
export const dezimaltext = (zahl: number): string => zahl.toFixed(6);

/** Prozentsatz des Shops in Basispunkten; ohne Angabe aus Steuer und Netto, wenn genau ein bekannter Satz dazu passt */
export function satzAus(prozent: number | null, brutto: Cents, steuer: Cents, bekannte: readonly BasisPoints[]): BasisPoints | null {
  if (prozent !== null) return Math.round(prozent * 100);
  if (steuer === 0) return 0;
  const passend = bekannte.filter((satz) => satz > 0 && Math.abs(brutto - netOf(brutto, satz, "brutto") - steuer) <= 1);
  return passend.length === 1 ? passend[0]! : null;
}

/** Kalendertag in Deutschland zu einem Zeitpunkt; WooCommerce nennt GMT-Zeiten ohne Zeitzone */
export const tagAus = (zeit: string): string => germanDay(new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(zeit) ? zeit : `${zeit}Z`));

/**
 * Shops runden je Position, die Bestellung insgesamt: Ein Unterschied von höchstens einem Cent je Position kommt an die größte.
 * Ein größerer heißt, dass etwas fehlt (Trinkgeld, eingelöster Gutschein eines Plugins); dann bleibt er stehen und fällt auf.
 */
export function anGesamtbetrag(positionen: ShopPosition[], brutto: Cents): ShopPosition[] {
  const rest = brutto - positionen.reduce((summe, p) => summe + p.brutto, 0);
  if (rest === 0 || Math.abs(rest) > positionen.length) return positionen;
  const groesste = positionen.reduce((a, b) => (b.brutto > a.brutto ? b : a));
  return positionen.map((p) => (p === groesste ? { ...p, brutto: p.brutto + rest } : p));
}

const summeBrutto = (positionen: readonly ShopPosition[]): Cents => positionen.reduce((s, p) => s + p.brutto, 0);

/** Teilt einen Betrag im Verhältnis der Gewichte auf ganze Cent, ohne Rest */
export function verteilen(betrag: Cents, gewichte: readonly number[]): Cents[] {
  // let: was noch zu verteilen ist
  let offen = betrag;
  // let: Gewichte, die noch nichts bekommen haben
  let rest = gewichte.reduce((s, g) => s + g, 0);
  return gewichte.map((gewicht) => {
    const teil = rest === 0 ? 0 : Math.round((offen * gewicht) / rest);
    offen -= teil;
    rest -= gewicht;
    return teil;
  });
}

/**
 * Positionen mit negativem Betrag (Aktion, Rabatt, Gutschrift) mindern die Artikel mit demselben Satz anteilig: Die Rechnung nennt den Preis
 * nach Rabatt. Reichen sie nicht, zählen auch Versand und Gebühren; reicht auch das nicht, bleibt der Abzug stehen.
 */
export function rabatteVerteilen(positionen: readonly ShopPosition[]): ShopPosition[] {
  // let: jeder Abzug mindert, was der vorige übrig ließ
  let ergebnis = positionen.filter((p) => p.brutto >= 0);
  for (const abzug of positionen.filter((p) => p.brutto < 0)) {
    const passend = ergebnis.filter((p) => p.satz === abzug.satz && p.brutto > 0);
    const artikel = passend.filter((p) => p.art === "artikel");
    const ziele = summeBrutto(artikel) + abzug.brutto >= 0 ? artikel : passend;
    if (ziele.length === 0 || summeBrutto(ziele) + abzug.brutto < 0) {
      ergebnis = [...ergebnis, abzug];
      continue;
    }
    const gewichte = ziele.map((p) => p.brutto);
    const [brutto, steuer] = [verteilen(abzug.brutto, gewichte), verteilen(abzug.steuer, gewichte)];
    // Nicht mit indexOf: Bei vielen Artikeln stünde der Server still
    const stellen = new Map(ziele.map((p, i) => [p, i]));
    ergebnis = ergebnis.map((p) => {
      const stelle = stellen.get(p);
      return stelle === undefined ? p : { ...p, brutto: p.brutto + brutto[stelle]!, steuer: p.steuer + steuer[stelle]! };
    });
  }
  return ergebnis;
}

/** Erstattete Beträge je Satz; null, wenn ein Satz fehlt oder die Summe nicht zur Erstattung passt und mehrere Sätze in Frage kommen */
export function erstattungTeile(
  gesamt: Cents,
  erstattet: { satz: BasisPoints | null; brutto: Cents }[],
  positionen: ShopPosition[],
): ShopErstattungTeil[] | null {
  const summe = erstattet.reduce((s, t) => s + t.brutto, 0);
  if (summe === gesamt && erstattet.every((t) => t.satz !== null)) {
    const saetze = [...new Set(erstattet.map((t) => t.satz!))].sort((a, b) => b - a);
    return saetze.map((satz) => ({ satz, brutto: erstattet.filter((t) => t.satz === satz).reduce((s, t) => s + t.brutto, 0) })).filter((t) => t.brutto > 0);
  }
  const saetze = [...new Set(positionen.filter((p) => p.brutto !== 0).map((p) => p.satz))];
  return saetze.length === 1 && saetze[0] !== null ? [{ satz: saetze[0]!, brutto: gesamt }] : null;
}
