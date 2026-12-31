import type { Cents } from "@haben/core";
import { parseCsv } from "../csv.ts";
import { cent, einmal, fertig, istTag, type Kassenabschluss, KassendateiError, type Kassendatei, zahl, zNummer } from "./kassentag.ts";

/* Kassenabschlüsse aus einer CSV-Tabelle mit einer Zeile je Tag */

/** Spalten der Tabelle mit den Überschriften, an denen OpenBuch sie erkennt; die erste steht in der Vorlage */
const SPALTEN = {
  datum: ["Datum", "Tag", "Buchungstag"],
  zNummer: ["Z-Nummer", "Z-Nr", "Z-Bon", "Z"],
  kasse: ["Kasse", "Kassen-ID"],
  umsatz19: ["Umsatz 19 %", "Brutto 19 %", "19 %"],
  umsatz7: ["Umsatz 7 %", "Brutto 7 %", "7 %"],
  umsatzOhne: ["Umsatz ohne Steuer", "Umsatz 0 %", "Steuerfrei", "0 %"],
  karte: ["Karte", "Kartenzahlungen", "EC", "Unbar"],
  trinkgeld: ["Trinkgeld auf Karte", "Trinkgeld"],
} as const;
type Spalte = keyof typeof SPALTEN;

export const KASSENVORLAGE = `\uFEFF${Object.values(SPALTEN)
  .map(([name]) => name)
  .join(";")}\r\n`;

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9%]/g, "");

function betragAus(text: string): number {
  const roh = text.replace(/[€\s]/g, "");
  if (roh === "") return 0;
  if (!/^-?(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(roh) && !/^-?\d+\.\d{1,2}$/.test(roh)) return Number.NaN;
  return /^-?\d+\.\d{1,2}$/.test(roh) ? Number(roh) : zahl(roh);
}

export function ausTabelle(text: string, klein: (tag: string) => boolean): Kassendatei {
  const ohneBom = text.replace(/^\uFEFF/, "");
  const erste = ohneBom.split(/\r?\n/, 1)[0] ?? "";
  const zeilen = parseCsv(ohneBom, [";", "\t", ","].find((t) => erste.includes(t)) ?? ";").filter((z) => z.some((f) => f.trim() !== ""));
  const kopf = (zeilen[0] ?? []).map(norm);
  const spalte = Object.fromEntries(Object.entries(SPALTEN).map(([k, namen]) => [k, kopf.findIndex((h) => namen.some((n) => norm(n) === h))])) as Record<
    Spalte,
    number
  >;
  if (spalte.datum < 0 || (spalte.umsatz19 < 0 && spalte.umsatz7 < 0 && spalte.umsatzOhne < 0)) {
    throw new KassendateiError("Die Tabelle braucht eine Spalte „Datum“ und mindestens eine wie „Umsatz 19 %“. Eine Vorlage lädst du unten herunter.");
  }
  const gelesen = new Set(Object.values(spalte));
  const breite = Math.max(...zeilen.map((z) => z.length));
  const ungelesen = Array.from({ length: breite }, (_, i) => i).filter((i) => !gelesen.has(i));
  const abschluesse = zeilen.slice(1).map((z): Kassenabschluss => {
    const feld = (name: Spalte) => (spalte[name] < 0 ? "" : (z[spalte[name]] ?? "").trim());
    const probleme: string[] = [];
    const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(feld("datum"));
    const datum = de ? `${de[3]}-${de[2]!.padStart(2, "0")}-${de[1]!.padStart(2, "0")}` : feld("datum");
    if (!istTag(datum)) probleme.push(`„${feld("datum")}“ ist kein Tag.`);
    const nummer = feld("zNummer") === "" ? null : zNummer(feld("zNummer"));
    if (feld("zNummer") !== "" && nummer === null) probleme.push(`„${feld("zNummer")}“ ist keine Z-Nummer.`);
    const betrag = (name: Spalte): Cents => {
      const wert = betragAus(feld(name));
      if (!Number.isNaN(wert) && wert >= 0) return cent(wert);
      probleme.push(`„${feld(name)}“ in „${SPALTEN[name][0]}“ ist kein Betrag ab 0.`);
      return 0;
    };
    const kleinunternehmer = klein(datum);
    const mitSteuer: [Spalte, number][] = [
      ["umsatz19", 1900],
      ["umsatz7", 700],
    ];
    const umsaetze: Kassenabschluss["umsaetze"] = mitSteuer.map(([name, steuersatz]) => ({
      steuer: { behandlung: "regulaer", steuersatz },
      betrag: betrag(name),
    }));
    if (kleinunternehmer && umsaetze.some((u) => u.betrag > 0))
      probleme.push("Du bist an diesem Tag Kleinunternehmer; trag den Umsatz in „Umsatz ohne Steuer“ ein.");
    umsaetze.push({ steuer: { behandlung: kleinunternehmer ? "kleinunternehmer" : "steuerfrei", steuersatz: 0 }, betrag: betrag("umsatzOhne") });
    for (const i of ungelesen) {
      const wert = (z[i] ?? "").trim();
      if (wert === "" || betragAus(wert) === 0) continue;
      const name = (zeilen[0]![i] ?? "").trim();
      probleme.push(
        `${name ? `Die Spalte „${name}“` : "Eine Spalte ohne Überschrift"} („${wert.slice(0, 40)}“) liest OpenBuch nicht. Lösch sie oder nimm eine Spalte der Vorlage.`,
      );
    }
    const karte = betrag("karte");
    return fertig({
      kasse: feld("kasse"),
      zNummer: nummer,
      datum,
      umsaetze: umsaetze.filter((u) => u.betrag > 0),
      karten: karte > 0 ? [{ zahlart: "Karte", betrag: karte }] : [],
      trinkgeld: betrag("trinkgeld"),
      trinkgeldAusgezahlt: true,
      privatentnahme: 0,
      probleme,
      hinweise: [],
    });
  });
  if (abschluesse.length === 0) throw new KassendateiError("Die Tabelle enthält keinen Tag.");
  return { art: "tabelle", abschluesse: einmal(abschluesse), geraete: [] };
}
