import type { BareinnahmeAngabe, Cents } from "@haben/core";
import { parseCsv } from "../csv.ts";
import { decodeText } from "../decode.ts";
import { unzipBegrenzt } from "../entpack-grenze.ts";
import { cent, einmal, euro, fertig, istTag, type Kassenabschluss, type Kassendatei, KassendateiError, type Kassengeraet, zahl, zNummer } from "./kassentag.ts";
import { ausTabelle } from "./kassentabelle.ts";

export { type Kassenabschluss, type Kassendatei, KassendateiError, type Kassengeraet } from "./kassentag.ts";
export { KASSENVORLAGE } from "./kassentabelle.ts";

/*
 * Kassenabschlüsse einer Registrierkasse mit TSE: aus dem Export nach DSFinV-K (BZSt, Version 2.x und 3.0.1, Kapitel 3.3
 * Kassenabschlussmodul: Z_GV_Typ, Z_Zahlart) oder aus einer CSV-Tabelle mit einer Zeile je Tag. Daraus wird eine
 * Tageseinnahme. Was OpenBuch dort nicht abbildet, etwa Gutscheine oder Anzahlungen, sperrt den Tag mit dem Grund, statt
 * geraten zu werden.
 */

type Zeile = Record<string, string>;

/** Die Dateien, die OpenBuch aus dem Export braucht; die Einzelbelege bleiben ungelesen */
const DATEIEN = ["cashpointclosing.csv", "businesscases.csv", "payment.csv", "vat.csv", "cashregister.csv", "tse.csv"] as const;

const nameVon = (pfad: string) => pfad.split("/").at(-1)!.toLowerCase();

function tabelle(text: string): Zeile[] {
  const [kopf, ...rest] = parseCsv(text.replace(/^\uFEFF/, ""), ";").filter((zeile) => zeile.some((feld) => feld.trim() !== ""));
  if (!kopf) return [];
  return rest.map((zeile) => Object.fromEntries(kopf.map((name, i) => [name.trim().toUpperCase(), (zeile[i] ?? "").trim()])));
}

const schluessel = (z: Zeile) => `${z.Z_KASSE_ID}|${z.Z_ERSTELLUNG}|${z.Z_NR}`;

const inDeutscherZeit = (zeit: string): string | null => {
  const am = new Date(zeit);
  return Number.isNaN(am.getTime()) ? null : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(am);
};

/** Kalendertag der Erstellung in deutscher Zeit */
function erstelltAm(z: Zeile): string | null {
  const zeit = z.Z_ERSTELLUNG ?? "";
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(zeit)) return inDeutscherZeit(zeit);
  const tag = zeit.slice(0, 10);
  return istTag(tag) ? tag : null;
}

/** Ein ausgefüllter Buchungstag geht vor (ISO 8601, auch mit Uhrzeit); null, wenn er sich nicht eindeutig lesen lässt */
function buchungstag(text: string): string | null {
  const [, tag, utc] = /^(\d{4}-\d{2}-\d{2})(?:[T ][\d:.]+(?:(Z)|[+-]\d{2}:?\d{2})?)?$/.exec(text) ?? [];
  if (!tag || !istTag(tag)) return null;
  return utc && inDeutscherZeit(text) !== tag ? null : tag;
}

/** Zählen als Umsatz des Tages: Verkäufe mit Pfand, Rabatten, Aufschlägen und dem Trinkgeld an den Unternehmer */
const UMSATZ = new Set(["Umsatz", "Pfand", "PfandRueckzahlung", "Rabatt", "Aufschlag", "TrinkgeldAG"]);
const UNBAR: Record<string, string> = {
  ECKarte: "EC-Karte",
  Kreditkarte: "Kreditkarte",
  ElZahlungsdienstleister: "Zahlungsdienst",
  Unbar: "Unbar",
};
/** Wie der Name einer unbaren Zahlart klingt, hinter der kein Geld vom Kartenanbieter kommt */
const KEIN_ANBIETER = /gutschein|guthaben|voucher|rechnung/i;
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
  Anzahlungseinstellung: "erhaltene Anzahlungen",
  Anzahlungsaufloesung: "verrechnete Anzahlungen",
  Forderungsentstehung: "Verkäufe auf Rechnung",
  Forderungsaufloesung: "bezahlte Rechnungen",
  Lohnzahlung: "ausgezahlten Lohn",
  Privateinlage: "private Einlagen",
  Einzahlung: "sonstige Einzahlungen",
  Auszahlung: "sonstige Auszahlungen",
  ZuschussEcht: "Zuschüsse",
  ZuschussUnecht: "Zuschüsse",
  ZuzahlungSachbezug: "Zuzahlungen zu Sachbezügen",
};

/**
 * Das Kassenabschlussmodul summiert dieselben Belege einmal nach Geschäftsvorfall und einmal nach Zahlart (Kapitel 3.3, auch
 * mit Anfangsbestand); Z_SE_ZAHLUNGEN und Z_SE_BARZAHLUNGEN nennen die Summen noch einmal. Weichen sie ab, fehlt etwas im
 * Export, und der Tag stünde mit falschem Umsatz oder Bargeld im Kassenbuch.
 */
function summenProblem(z: Zeile, faelle: Zeile[], zahlungen: Zeile[]): string | null {
  const summe = (zeilen: Zeile[], feld: string) => cent(zeilen.reduce((s, zeile) => s + zahl(zeile[feld]), 0));
  const umsatz = summe(faelle, "Z_UMS_BRUTTO");
  if (zahlungen.length === 0)
    return umsatz === 0 && !cent(zahl(z.Z_SE_ZAHLUNGEN)) ? null : "Der Abschluss nennt keine Zahlarten; ob mit Karte gezahlt wurde, bleibt offen.";
  const gezahlt = summe(zahlungen, "Z_ZAHLART_BETRAG");
  const bar = summe(
    zahlungen.filter((zahlung) => zahlung.ZAHLART_TYP === "Bar"),
    "Z_ZAHLART_BETRAG",
  );
  const vergleiche: [string, Cents, string, Cents][] = [
    ["Die Umsätze und Geldbewegungen ergeben", umsatz, "die Zahlarten", gezahlt],
    ...(z.Z_SE_ZAHLUNGEN
      ? [["Der Abschluss nennt als Summe der Zahlungen", cent(zahl(z.Z_SE_ZAHLUNGEN)), "seine Zahlarten ergeben", gezahlt] as [string, Cents, string, Cents]]
      : []),
    ...(z.Z_SE_BARZAHLUNGEN
      ? [["Der Abschluss nennt als Summe der Barzahlungen", cent(zahl(z.Z_SE_BARZAHLUNGEN)), "seine Zahlarten ergeben", bar] as [string, Cents, string, Cents]]
      : []),
  ];
  const abweichung = vergleiche.find(([, a, , b]) => a !== b && !Number.isNaN(a) && !Number.isNaN(b));
  if (!abweichung) return null;
  const [links, a, rechts, b] = abweichung;
  return `${links} ${euro(a)}, ${rechts} ${euro(b)}. Der Export ist unvollständig oder fehlerhaft; exportiere ihn neu oder trag den Tag von Hand ein.`;
}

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

function dsfinvkTag(
  z: Zeile,
  faelle: Zeile[],
  zahlungen: Zeile[],
  saetze: Map<string, number>,
  waehrung: string,
  klein: (tag: string) => boolean,
): Kassenabschluss {
  const angabe = z.Z_BUCHUNGSTAG ?? "";
  const gebucht = angabe === "" ? null : buchungstag(angabe);
  const datum = gebucht ?? erstelltAm(z);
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
  if (angabe !== "" && !gebucht) tag.probleme.push(`Den Buchungstag „${angabe}“ kann OpenBuch nicht eindeutig lesen.`);
  else if (!datum) tag.probleme.push("Der Abschluss nennt keinen lesbaren Tag.");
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

  for (const feld of ["Z_SE_ZAHLUNGEN", "Z_SE_BARZAHLUNGEN"]) if (Number.isNaN(zahl(z[feld]))) tag.probleme.push(`„${z[feld]}“ ist kein Betrag.`);
  const summen = summenProblem(z, faelle, zahlungen);
  if (summen) tag.probleme.push(summen);
  const karten = new Map<string, number>();
  for (const zahlung of zahlungen) {
    const typ = zahlung.ZAHLART_TYP ?? "";
    const betrag = zahl(zahlung.Z_ZAHLART_BETRAG);
    if (Number.isNaN(betrag)) tag.probleme.push(`„${zahlung.Z_ZAHLART_BETRAG}“ ist kein Betrag.`);
    else if (betrag !== 0 && (typ === "Guthabenkarte" || (typ === "Unbar" && KEIN_ANBIETER.test(zahlung.ZAHLART_NAME ?? ""))))
      // Eine Guthabenkarte ist wie ein Gutschein vorab bezahlt (Anhang D, Beispiel 1.4.3): Kein Anbieter zahlt das Geld noch aus
      tag.probleme.push(
        `Zahlungen mit „${zahlung.ZAHLART_NAME || typ}“ (${typ}, ${euro(cent(betrag))}) zahlt kein Kartenanbieter aus; den Tag trägst du von Hand ein.`,
      );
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
  tag.karten.sort((a, b) => a.zahlart.localeCompare(b.zahlart));
  return fertig(tag);
}

function ausDsfinvk(dateien: Map<string, string>, klein: (tag: string) => boolean): Omit<Kassendatei, "art"> {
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
  const [koepfe, faelle, zahlungen, steuer, kassen, tse] = [
    gruppe(kopf),
    gruppe(lies("businesscases.csv")),
    gruppe(lies("payment.csv")),
    gruppe(lies("vat.csv")),
    gruppe(lies("cashregister.csv")),
    gruppe(lies("tse.csv")),
  ];
  const verwaist = [...faelle, ...zahlungen].find(([k]) => !koepfe.has(k))?.[1][0];
  if (verwaist) throw new KassendateiError(`Im Export stehen Beträge zu Z ${verwaist.Z_NR}, der Abschluss dazu fehlt. Exportiere den Zeitraum neu.`);
  const abschluesse = [...koepfe].map(([k, [z, ...weitere]]) => {
    const saetze = new Map((steuer.get(k) ?? []).map((s) => [s.UST_SCHLUESSEL ?? "", zahl(s.UST_SATZ)]));
    const tag = dsfinvkTag(z!, faelle.get(k) ?? [], zahlungen.get(k) ?? [], saetze, kassen.get(k)?.[0]?.KASSE_BASISWAEH_CODE ?? "", klein);
    return weitere.length === 0 ? tag : fertig({ ...tag, probleme: ["Der Abschluss steht im Export zweimal. Exportiere den Zeitraum neu.", ...tag.probleme] });
  });
  const geraete = [...kassen].map(([k, [g]]) => ({
    kasse: g?.Z_KASSE_ID ?? "",
    hersteller: g?.KASSE_BRAND ?? "",
    modell: g?.KASSE_MODELL ?? "",
    seriennummer: g?.KASSE_SERIENNR ?? "",
    software: [g?.KASSE_SW_BRAND, g?.KASSE_SW_VERSION].filter(Boolean).join(" "),
    tse: (tse.get(k) ?? []).map((t) => t.TSE_SERIAL ?? "").filter(Boolean),
  }));
  return { abschluesse, geraete };
}

/** Jede Kasse einmal, mit den jüngsten Angaben und allen TSE, die sie hatte */
function geraeteEinmal(alle: readonly Kassengeraet[]): Kassengeraet[] {
  const geraete = new Map<string, Kassengeraet>();
  for (const g of alle) geraete.set(g.kasse, { ...g, tse: [...new Set([...(geraete.get(g.kasse)?.tse ?? []), ...g.tse])] });
  return [...geraete.values()];
}

function entpackt(bytes: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipBegrenzt(bytes, undefined, (name) => (DATEIEN as readonly string[]).includes(nameVon(name)));
  } catch (error) {
    throw new KassendateiError(error instanceof Error && error.message.startsWith("Die Datei") ? error.message : "Das ZIP lässt sich nicht lesen.");
  }
}

/** Die Dateien je Export: Liegen mehrere in einem ZIP, hat jeder seinen Ordner */
function exporteAus(dateien: Record<string, Uint8Array>): Map<string, string>[] {
  const pfade = Object.keys(dateien).sort((a, b) => a.localeCompare(b));
  const mehrere = pfade.filter((pfad) => nameVon(pfad) === "cashpointclosing.csv").length > 1;
  const exporte = new Map<string, Map<string, string>>();
  for (const pfad of pfade) {
    const ordner = mehrere ? pfad.slice(0, pfad.lastIndexOf("/") + 1) : "";
    const texte = exporte.get(ordner) ?? new Map<string, string>();
    if (texte.has(nameVon(pfad))) throw new KassendateiError(`Im ZIP liegt ${nameVon(pfad)} zweimal zu einem Export. Lies die Exporte einzeln ein.`);
    exporte.set(ordner, texte.set(nameVon(pfad), decodeText(dateien[pfad]!)));
  }
  return exporte.size > 0 ? [...exporte.values()] : [new Map()];
}

/** Liest einen Export nach DSFinV-K (ZIP) oder eine CSV-Tabelle; `kleinunternehmer` sagt, ob das an einem Tag gilt */
export function leseKassendatei(bytes: Uint8Array, kleinunternehmer: (tag: string) => boolean): Kassendatei {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return ausTabelle(decodeText(bytes), kleinunternehmer);
  const exporte = exporteAus(entpackt(bytes)).map((dateien) => ausDsfinvk(dateien, kleinunternehmer));
  return {
    art: "dsfinvk",
    abschluesse: einmal(exporte.flatMap((e) => e.abschluesse)),
    geraete: geraeteEinmal(exporte.flatMap((e) => e.geraete)),
  };
}
