import type { BareinnahmeAngabe, Cents } from "@haben/core";
import { parseCsv } from "../csv.ts";
import { decodeText } from "../decode.ts";
import { unzipBegrenzt } from "../entpack-grenze.ts";

/*
 * Kassenabschlüsse einer Registrierkasse mit TSE: aus dem Export nach DSFinV-K (BZSt, Version 2.x und 3.0.1, Kapitel 3.3
 * Kassenabschlussmodul: Z_GV_Typ, Z_Zahlart) oder aus einer CSV-Tabelle mit einer Zeile je Tag. Daraus wird eine
 * Tageseinnahme. Was OpenBuch dort nicht abbildet, etwa Gutscheine oder Anzahlungen, sperrt den Tag mit dem Grund, statt
 * geraten zu werden.
 */

export interface Kassenabschluss {
  /** ID der Kasse aus dem Export, leer in einer Tabelle ohne Spalte */
  kasse: string;
  zNummer: number | null;
  datum: string;
  umsaetze: { steuer: BareinnahmeAngabe; betrag: Cents }[];
  /** Unbare Zahlungen je Zahlart, wie die Kasse sie nennt */
  karten: { zahlart: string; betrag: Cents }[];
  trinkgeld: Cents;
  trinkgeldAusgezahlt: boolean;
  privatentnahme: Cents;
  /** Warum sich der Tag nicht übernehmen lässt */
  probleme: string[];
  /** Was übrig bleibt und von Hand zu klären ist */
  hinweise: string[];
}

/** Angaben zur Kasse für die Mitteilung nach § 146a Abs. 4 AO */
export interface Kassengeraet {
  kasse: string;
  hersteller: string;
  modell: string;
  seriennummer: string;
  software: string;
  tse: string[];
}

export interface Kassendatei {
  art: "dsfinvk" | "tabelle";
  abschluesse: Kassenabschluss[];
  geraete: Kassengeraet[];
}

export class KassendateiError extends Error {}

type Zeile = Record<string, string>;

/** Die Dateien, die OpenBuch aus dem Export braucht; die Einzelbelege bleiben ungelesen */
const DATEIEN = ["cashpointclosing.csv", "businesscases.csv", "payment.csv", "vat.csv", "cashregister.csv", "tse.csv"] as const;

const nameVon = (pfad: string) => pfad.split("/").at(-1)!.toLowerCase();

const zahl = (text: string | undefined): number => {
  const wert = (text ?? "").trim();
  if (wert === "") return 0;
  return /^-?(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(wert) ? Number(wert.replaceAll(".", "").replace(",", ".")) : Number.NaN;
};
/** Die Beträge haben bis zu fünf Nachkommastellen: erst summieren, dann auf Cent runden */
const cent = (euro: number): Cents => Math.round(euro * 100 + Math.sign(euro) * 1e-6) + 0;

const euro = (cents: Cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;

function tabelle(text: string): Zeile[] {
  const [kopf, ...rest] = parseCsv(text.replace(/^\uFEFF/, ""), ";").filter((zeile) => zeile.some((feld) => feld.trim() !== ""));
  if (!kopf) return [];
  return rest.map((zeile) => Object.fromEntries(kopf.map((name, i) => [name.trim().toUpperCase(), (zeile[i] ?? "").trim()])));
}

const schluessel = (z: Zeile) => `${z.Z_KASSE_ID}|${z.Z_ERSTELLUNG}|${z.Z_NR}`;

/** Buchungstag des Abschlusses, sonst der Kalendertag der Erstellung in deutscher Zeit */
function tagVon(z: Zeile): string | null {
  const tag = z.Z_BUCHUNGSTAG ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(tag)) return tag;
  const zeit = z.Z_ERSTELLUNG ?? "";
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(zeit)) {
    const am = new Date(zeit);
    return Number.isNaN(am.getTime()) ? null : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(am);
  }
  return /^\d{4}-\d{2}-\d{2}/.exec(zeit)?.[0] ?? null;
}

/** Zählen als Umsatz des Tages: Verkäufe mit Pfand, Rabatten, Aufschlägen und dem Trinkgeld an den Unternehmer */
const UMSATZ = new Set(["Umsatz", "Pfand", "PfandRueckzahlung", "Rabatt", "Aufschlag", "TrinkgeldAG"]);
const UNBAR: Record<string, string> = {
  ECKarte: "EC-Karte",
  Kreditkarte: "Kreditkarte",
  ElZahlungsdienstleister: "Zahlungsdienst",
  Guthabenkarte: "Guthabenkarte",
  Unbar: "Unbar",
};
/** Geldbewegungen, zu denen die Datei nicht sagt, wohin sie gehören: Der Tag geht, die Bewegung bleibt für die Hand */
const NUR_HINWEIS: Record<string, (betrag: Cents) => string> = {
  Geldtransit: (betrag) => `${euro(Math.abs(betrag))} ${betrag < 0 ? "zur Bank gebracht oder in den Tresor gelegt" : "Wechselgeld in die Kasse gelegt"}`,
  DifferenzSollIst: (betrag) => `Kassendifferenz: ${euro(Math.abs(betrag))} ${betrag < 0 ? "zu wenig" : "zu viel"}`,
};
/** Übrige Geschäftsvorfälle nach Anhang C der DSFinV-K, wie sie in der Meldung heißen */
const GESPERRT: Record<string, string> = {
  MehrzweckgutscheinKauf: "verkaufte Gutscheine",
  MehrzweckgutscheinEinloesung: "eingelöste Gutscheine",
  EinzweckgutscheinKauf: "verkaufte Gutscheine",
  EinzweckgutscheinEinloesung: "eingelöste Gutscheine",
  AnzahlungEinstellung: "erhaltene Anzahlungen",
  AnzahlungAufloesung: "verrechnete Anzahlungen",
  Forderungsentstehung: "Verkäufe auf Rechnung",
  Forderungsaufloesung: "bezahlte Rechnungen",
  Lohnzahlung: "ausgezahlten Lohn",
  Privateinlage: "private Einlagen",
  Einzahlung: "sonstige Einzahlungen",
  Auszahlung: "sonstige Auszahlungen",
  ZuschussEcht: "Zuschüsse",
  ZuschussUnecht: "Zuschüsse",
};

/**
 * Steuer zu einem Schlüssel (Anlage 2 der DSFinV-K): 1 und 2 sind allgemeiner und ermäßigter Satz, 11 und 12 dieselben mit
 * festem Satz, 6 ist steuerfrei. Bei einem Kleinunternehmer weist die Kasse keine Steuer aus.
 */
function steuerZu(key: string, satz: number | undefined, kleinunternehmer: boolean): BareinnahmeAngabe | string {
  if (kleinunternehmer) {
    if (["5", "6", "7"].includes(key)) return { behandlung: "kleinunternehmer", steuersatz: 0 };
    return "Die Kasse weist Umsatzsteuer aus, du bist an diesem Tag aber Kleinunternehmer. Klär das zuerst an der Kasse.";
  }
  const prozent = satz ?? { 1: 19, 2: 7, 11: 19, 12: 7 }[key];
  if (["1", "11"].includes(key) && prozent === 19) return { behandlung: "regulaer", steuersatz: 1900 };
  if (["2", "12"].includes(key) && prozent === 7) return { behandlung: "regulaer", steuersatz: 700 };
  if (key === "6") return { behandlung: "steuerfrei", steuersatz: 0 };
  return `Umsatz mit dem Steuerschlüssel ${key || "ohne Nummer"}${prozent === undefined ? "" : ` (${String(prozent).replace(".", ",")} %)`} trägst du von Hand ein.`;
}

function zNummer(text: string): number | null {
  const wert = Number(text);
  return Number.isInteger(wert) && wert >= 1 && wert <= 9_999_999 ? wert : null;
}

function dsfinvkTag(
  z: Zeile,
  faelle: Zeile[],
  zahlungen: Zeile[],
  saetze: Map<string, number>,
  waehrung: string,
  klein: (tag: string) => boolean,
): Kassenabschluss {
  const datum = tagVon(z);
  const nummer = zNummer(z.Z_NR ?? "");
  const tag: Kassenabschluss = {
    kasse: z.Z_KASSE_ID ?? "",
    zNummer: nummer,
    datum: datum ?? "",
    umsaetze: [],
    karten: [],
    trinkgeld: 0,
    trinkgeldAusgezahlt: true,
    privatentnahme: 0,
    probleme: [],
    hinweise: [],
  };
  if (!datum) tag.probleme.push("Der Abschluss nennt keinen lesbaren Tag.");
  if (nummer === null) tag.probleme.push(`„${z.Z_NR}“ ist keine Z-Nummer.`);
  if (waehrung && waehrung !== "EUR") tag.probleme.push(`Die Kasse rechnet in ${waehrung}, das Kassenbuch in Euro.`);

  const umsatz = new Map<string, { steuer: BareinnahmeAngabe; summe: number }>();
  const trinkgeld = { ein: 0, aus: 0 };
  const entnahmen: number[] = [];
  const andere = new Map<string, number>();
  for (const fall of faelle) {
    const typ = fall.GV_TYP ?? "";
    const brutto = zahl(fall.Z_UMS_BRUTTO);
    if (Number.isNaN(brutto)) {
      tag.probleme.push(`„${fall.Z_UMS_BRUTTO}“ ist kein Betrag.`);
      continue;
    }
    if (brutto === 0 || typ === "Anfangsbestand") continue;
    if (fall.AGENTUR_ID && fall.AGENTUR_ID !== "0") {
      tag.probleme.push("Verkäufe für andere (Agenturgeschäft) trägst du von Hand ein.");
    } else if (UMSATZ.has(typ)) {
      const key = fall.UST_SCHLUESSEL ?? "";
      const steuer = steuerZu(key, saetze.get(key), klein(datum ?? ""));
      if (typeof steuer === "string") {
        tag.probleme.push(steuer);
        continue;
      }
      const k = `${steuer.behandlung}:${steuer.steuersatz}`;
      umsatz.set(k, { steuer, summe: (umsatz.get(k)?.summe ?? 0) + brutto });
    } else if (typ === "TrinkgeldAN") trinkgeld[brutto > 0 ? "ein" : "aus"] += Math.abs(brutto);
    else if (typ === "Privatentnahme" && brutto < 0) entnahmen.push(-brutto);
    else andere.set(typ, (andere.get(typ) ?? 0) + brutto);
  }
  for (const { steuer, summe } of umsatz.values()) {
    const betrag = cent(summe);
    if (betrag < 0) tag.probleme.push(`Der Umsatz ist an diesem Tag negativ (${euro(betrag)}); trag die Erstattung von Hand ein.`);
    else if (betrag > 0) tag.umsaetze.push({ steuer, betrag });
  }
  tag.umsaetze.sort((a, b) => b.steuer.steuersatz - a.steuer.steuersatz);
  tag.privatentnahme = cent(entnahmen.reduce((summe, e) => summe + e, 0));
  tag.trinkgeld = cent(trinkgeld.ein);
  tag.trinkgeldAusgezahlt = trinkgeld.aus > 0 || trinkgeld.ein === 0;
  if (trinkgeld.aus > 0 && cent(trinkgeld.aus) !== cent(trinkgeld.ein))
    tag.probleme.push("Trinkgeld für Angestellte ist nur zum Teil ausgezahlt; trag den Tag von Hand ein.");
  for (const [typ, summe] of andere) {
    if (cent(summe) === 0) continue;
    const hinweis = NUR_HINWEIS[typ];
    if (hinweis) tag.hinweise.push(`${hinweis(cent(summe))}. Das bucht der Import nicht.`);
    else tag.probleme.push(`Der Abschluss enthält ${GESPERRT[typ] ?? `„${typ}“`} (${euro(Math.abs(cent(summe)))}); den Tag trägst du von Hand ein.`);
  }

  if (tag.umsaetze.length > 0 && zahlungen.length === 0) tag.probleme.push("Der Abschluss nennt keine Zahlarten; ob mit Karte gezahlt wurde, bleibt offen.");
  const karten = new Map<string, number>();
  for (const zahlung of zahlungen) {
    const typ = zahlung.ZAHLART_TYP ?? "";
    const betrag = zahl(zahlung.Z_ZAHLART_BETRAG);
    if (Number.isNaN(betrag)) tag.probleme.push(`„${zahlung.Z_ZAHLART_BETRAG}“ ist kein Betrag.`);
    else if (betrag !== 0 && typ in UNBAR) {
      const name = zahlung.ZAHLART_NAME || UNBAR[typ]!;
      karten.set(name, (karten.get(name) ?? 0) + betrag);
      if (typ === "Unbar") tag.hinweise.push(`„${name}“ zählt als Kartenzahlung. Ist es ein Kauf auf Rechnung, trag den Tag von Hand ein.`);
    } else if (cent(betrag) !== 0 && typ !== "Bar")
      tag.probleme.push(`Die Zahlart „${zahlung.ZAHLART_NAME || typ}“ (${euro(cent(betrag))}) kennt OpenBuch nicht; trag den Tag von Hand ein.`);
  }
  for (const [zahlart, summe] of karten) {
    const betrag = cent(summe);
    if (betrag < 0) tag.probleme.push(`„${zahlart}“ ist an diesem Tag negativ (${euro(betrag)}); trag den Tag von Hand ein.`);
    else if (betrag > 0) tag.karten.push({ zahlart, betrag });
  }
  return fertig(tag);
}

function fertig(tag: Kassenabschluss): Kassenabschluss {
  return { ...tag, probleme: [...new Set(tag.probleme)], hinweise: [...new Set(tag.hinweise)] };
}

function ausDsfinvk(dateien: Map<string, string>, klein: (tag: string) => boolean): Kassendatei {
  const lies = (name: (typeof DATEIEN)[number]) => tabelle(dateien.get(name) ?? "");
  const kopf = lies("cashpointclosing.csv");
  if (kopf.length === 0 || !dateien.has("businesscases.csv")) {
    throw new KassendateiError("Im Export fehlen die Kassenabschlüsse (cashpointclosing.csv und businesscases.csv).");
  }
  const gruppe = (zeilen: Zeile[]) => {
    const gruppen = new Map<string, Zeile[]>();
    for (const zeile of zeilen) gruppen.set(schluessel(zeile), [...(gruppen.get(schluessel(zeile)) ?? []), zeile]);
    return gruppen;
  };
  const [faelle, zahlungen, steuer, kassen, tse] = [
    gruppe(lies("businesscases.csv")),
    gruppe(lies("payment.csv")),
    gruppe(lies("vat.csv")),
    gruppe(lies("cashregister.csv")),
    gruppe(lies("tse.csv")),
  ];
  const abschluesse = kopf.map((z) => {
    const k = schluessel(z);
    const saetze = new Map((steuer.get(k) ?? []).map((s) => [s.UST_SCHLUESSEL ?? "", zahl(s.UST_SATZ)]));
    return dsfinvkTag(z, faelle.get(k) ?? [], zahlungen.get(k) ?? [], saetze, kassen.get(k)?.[0]?.KASSE_BASISWAEH_CODE ?? "", klein);
  });
  const geraete = new Map<string, Kassengeraet>();
  for (const [k, [g]] of kassen) {
    const id = g?.Z_KASSE_ID ?? "";
    const bisher = geraete.get(id);
    geraete.set(id, {
      kasse: id,
      hersteller: g?.KASSE_BRAND ?? "",
      modell: g?.KASSE_MODELL ?? "",
      seriennummer: g?.KASSE_SERIENNR ?? "",
      software: [g?.KASSE_SW_BRAND, g?.KASSE_SW_VERSION].filter(Boolean).join(" "),
      tse: [...new Set([...(bisher?.tse ?? []), ...(tse.get(k) ?? []).map((t) => t.TSE_SERIAL ?? "").filter(Boolean)])],
    });
  }
  return { art: "dsfinvk", abschluesse: sortiert(abschluesse), geraete: [...geraete.values()] };
}

const sortiert = (tage: Kassenabschluss[]) =>
  tage.sort((a, b) => a.datum.localeCompare(b.datum) || a.kasse.localeCompare(b.kasse) || (a.zNummer ?? 0) - (b.zNummer ?? 0));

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

function ausTabelle(text: string, klein: (tag: string) => boolean): Kassendatei {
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
  const abschluesse = zeilen.slice(1).map((z): Kassenabschluss => {
    const feld = (name: Spalte) => (spalte[name] < 0 ? "" : (z[spalte[name]] ?? "").trim());
    const probleme: string[] = [];
    const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(feld("datum"));
    const datum = de ? `${de[3]}-${de[2]!.padStart(2, "0")}-${de[1]!.padStart(2, "0")}` : feld("datum");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || Number.isNaN(Date.parse(datum))) probleme.push(`„${feld("datum")}“ ist kein Tag.`);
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
  return { art: "tabelle", abschluesse: sortiert(abschluesse), geraete: [] };
}

function entpackt(bytes: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipBegrenzt(bytes, undefined, (name) => (DATEIEN as readonly string[]).includes(nameVon(name)));
  } catch (error) {
    throw new KassendateiError(error instanceof Error && error.message.startsWith("Die Datei") ? error.message : "Das ZIP lässt sich nicht lesen.");
  }
}

/** Liest einen Export nach DSFinV-K (ZIP) oder eine CSV-Tabelle; `kleinunternehmer` sagt, ob das an einem Tag gilt */
export function leseKassendatei(bytes: Uint8Array, kleinunternehmer: (tag: string) => boolean): Kassendatei {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return ausTabelle(decodeText(bytes), kleinunternehmer);
  const dateien = entpackt(bytes);
  // Mehrere Exporte in einem ZIP (ein Ordner je Tag): gleichnamige Dateien hintereinander, die Kopfzeile nur einmal
  const texte = new Map<string, string>();
  for (const [pfad, inhalt] of Object.entries(dateien).sort(([a], [b]) => a.localeCompare(b))) {
    const text = decodeText(inhalt)
      .replace(/^\uFEFF/, "")
      .trimEnd();
    const name = nameVon(pfad);
    const bisher = texte.get(name);
    const kopf = text.split(/\r?\n/, 1)[0]!;
    if (bisher && bisher.split(/\r?\n/, 1)[0] !== kopf) throw new KassendateiError(`Das ZIP enthält ${name} in zwei Fassungen. Lies die Exporte einzeln ein.`);
    texte.set(name, bisher ? `${bisher}\r\n${text.slice(kopf.length).trimStart()}` : text);
  }
  return ausDsfinvk(texte, kleinunternehmer);
}
