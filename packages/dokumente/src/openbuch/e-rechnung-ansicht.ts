import { readEInvoiceDocument, type DocumentAttachment } from "@speicherstadt/einvoice/read-document";
import { UNITS } from "@haben/core";
import { betragText, datumText, type Knoten, suche, wert, zahl, zahlText } from "./e-rechnung-baum.ts";

/*
 * Lesbare Ansicht einer E-Rechnung: was die XML-Datei sagt, mit deutschen Namen und Schreibweisen, ohne etwas umzurechnen.
 * Maßgeblich ist bei ZUGFeRD dieser Teil, nicht das PDF.
 */

export interface Angabe {
  name: string;
  wert: string;
}

export interface AnsichtZeile {
  nummer: string;
  name: string;
  beschreibung: string;
  menge: string;
  preis: string;
  satz: string;
  netto: string;
  zusatz: string[];
}

export interface AnsichtSteuer {
  satz: string;
  netto: string;
  steuer: string;
  grund: string;
}

export interface AnsichtAnhang {
  name: string;
  beschreibung: string;
  /** Platz in der Datei, für den Download; null, wenn die Datei nur eine Adresse nennt */
  platz: number | null;
  groesse: number;
  uri: string | null;
}

export interface ERechnungAnsicht {
  titel: string;
  kopf: Angabe[];
  verkaeufer: Angabe[];
  kaeufer: Angabe[];
  weitere: { titel: string; angaben: Angabe[] }[];
  zeilen: AnsichtZeile[];
  /** Wie viele Positionen die Ansicht weglässt; sie stehen in der Datei */
  weitereZeilen: number;
  nachlaesse: { text: string; betrag: string }[];
  steuern: AnsichtSteuer[];
  summen: { name: string; betrag: string; stark: boolean }[];
  zahlung: Angabe[];
  hinweise: string[];
  anhaenge: AnsichtAnhang[];
}

const ARTEN: Record<string, string> = {
  "326": "Teilrechnung",
  "380": "Rechnung",
  "381": "Gutschrift",
  "384": "Korrigierte Rechnung",
  "386": "Vorauszahlungsrechnung",
  "389": "Rechnung, vom Kunden ausgestellt",
  "875": "Abschlagsrechnung (Bau)",
  "876": "Teilschlussrechnung (Bau)",
  "877": "Schlussrechnung (Bau)",
};

const KATEGORIEN: Record<string, string> = {
  S: "",
  Z: "Nullsatz",
  E: "steuerfrei",
  AE: "Steuer schuldet der Kunde (§ 13b UStG)",
  K: "innergemeinschaftliche Lieferung",
  G: "Ausfuhr",
  O: "nicht steuerbar",
};

const ZAHLWEGE: Record<string, string> = {
  "10": "Barzahlung",
  "20": "Scheck",
  "30": "Überweisung",
  "42": "Zahlung auf ein Bankkonto",
  "48": "Karte",
  "49": "Lastschrift",
  "54": "Kreditkarte",
  "55": "Debitkarte",
  "57": "Dauerauftrag",
  "58": "SEPA-Überweisung",
  "59": "SEPA-Lastschrift",
  "68": "Online-Zahlungsdienst",
  "97": "Verrechnung",
};

/** So viel zeigt die Seite; eine längere Rechnung steht ganz in der Datei */
const HOECHSTENS_ZEILEN = 500;
const HOECHSTENS_JE_LISTE = 100;

const einheitName = new Map(Object.entries(UNITS).map(([name, code]) => [code as string, name]));

const angaben = (paare: readonly (readonly [string, string | undefined])[]): Angabe[] => paare.flatMap(([name, w]) => (w ? [{ name, wert: w }] : []));

const verbunden = (teile: readonly (string | undefined)[], trenner = ", ") => teile.filter(Boolean).join(trenner) || undefined;

/** Ein Betrag in der Schreibweise der Datei; was keine Zahl ist, bleibt sichtbar, wie es dasteht */
function betrag(text: string | undefined, waehrung: string): string {
  const z = zahl(text);
  return z === undefined ? (text ?? "") : betragText(z, waehrung);
}

const satzText = (satz: string | undefined, kategorie: string | undefined) => {
  const z = zahl(satz);
  const prozent = z === undefined ? (satz ?? "") : `${zahlText(z)}\u00a0%`;
  return [kategorie && kategorie !== "S" && z === 0n ? "" : prozent, KATEGORIEN[kategorie ?? ""] ?? kategorie].filter(Boolean).join(" ");
};

const zeitraum = (von: string | undefined, bis: string | undefined) => {
  const [a, b] = [datumText(von), datumText(bis)];
  return a && b && a !== b ? `${a} bis ${b}` : (a ?? b);
};

type Wert = (term: string) => string | undefined;
type Kennungen = Record<"name" | "strasse" | "zusatz" | "ort" | "plz" | "land", string>;
const VERKAEUFER: Kennungen = { name: "BT-27", strasse: "BT-35", zusatz: "BT-36", ort: "BT-37", plz: "BT-38", land: "BT-40" };
const KAEUFER: Kennungen = { name: "BT-44", strasse: "BT-50", zusatz: "BT-51", ort: "BT-52", plz: "BT-53", land: "BT-55" };

const anschrift = (w: Wert, k: Kennungen) => verbunden([w(k.strasse), w(k.zusatz), verbunden([w(k.plz), w(k.ort)], " "), w(k.land)]);

function zeile(knoten: Knoten, waehrung: string): AnsichtZeile {
  const w = (term: string) => wert(knoten, term);
  const menge = zahl(w("BT-129"));
  const code = w("BT-130");
  const basis = zahl(w("BT-149"));
  return {
    nummer: w("BT-126") ?? "",
    name: w("BT-153") ?? "",
    beschreibung: w("BT-154") ?? "",
    menge: verbunden([menge === undefined ? w("BT-129") : zahlText(menge), code ? (einheitName.get(code) ?? code) : undefined], " ") ?? "",
    preis: `${betrag(w("BT-146"), waehrung)}${basis !== undefined && zahlText(basis) !== "1" ? ` je ${zahlText(basis)}` : ""}`,
    satz: satzText(w("BT-152"), w("BT-151")),
    netto: betrag(w("BT-131"), waehrung),
    zusatz: [
      ...suche(knoten, "BG-27")
        .slice(0, HOECHSTENS_JE_LISTE)
        .map((k) => `Nachlass ${betrag(wert(k, "BT-136"), waehrung)}${wert(k, "BT-139") ? `: ${wert(k, "BT-139")}` : ""}`),
      ...suche(knoten, "BG-28")
        .slice(0, HOECHSTENS_JE_LISTE)
        .map((k) => `Zuschlag ${betrag(wert(k, "BT-141"), waehrung)}${wert(k, "BT-144") ? `: ${wert(k, "BT-144")}` : ""}`),
      ...[zeitraum(w("BT-134"), w("BT-135"))].flatMap((z) => (z ? [`Zeitraum ${z}`] : [])),
      ...[w("BT-155")].flatMap((nr) => (nr ? [`Artikelnummer ${nr}`] : [])),
      ...suche(knoten, "BT-127").flatMap((k) => (k.value ? [k.value] : [])),
    ],
  };
}

/** Skontozeilen nach XRechnung (#SKONTO#TAGE=…#PROZENT=…#) als Satz, der übrige Text der Zahlungsbedingungen unverändert */
function zahlungsbedingungen(text: string | undefined, waehrung: string): string | undefined {
  return (
    text
      ?.split("\n")
      .map((z) => {
        const t = /^\s*#(SKONTO|VERZUG)#TAGE=(\d+)#PROZENT=([\d.]+)(?:#BASISBETRAG=(-?[\d.]+))?#\s*$/.exec(z);
        if (!t) return z.trim();
        const prozent = `${zahlText(zahl(t[3]) ?? 0n)}\u00a0%`;
        const basis = t[4] ? ` auf ${betrag(t[4], waehrung)}` : "";
        return t[1] === "SKONTO" ? `${prozent} Skonto${basis} bei Zahlung innerhalb von ${t[2]} Tagen` : `${prozent} Verzugszins${basis} nach ${t[2]} Tagen`;
      })
      .filter(Boolean)
      .join("\n") || undefined
  );
}

const anhang = (a: DocumentAttachment, platz: number): AnsichtAnhang => ({
  name: a.filename ?? a.id ?? `Anhang ${platz + 1}`,
  beschreibung: a.description ?? "",
  platz: a.content ? platz : null,
  groesse: a.content?.byteLength ?? 0,
  uri: a.uri && /^https?:\/\//i.test(a.uri) ? a.uri : null,
});

/** Die Anhänge (BG-24) mit Inhalt; Name und Typ sind Behauptungen des Absenders */
export const eRechnungAnhaenge = (xml: string): DocumentAttachment[] => readEInvoiceDocument(xml).attachments;

const verkaeufer = (w: Wert) =>
  angaben([
    ["Name", w("BT-27")],
    ["Handelsname", w("BT-28") === w("BT-27") ? undefined : w("BT-28")],
    ["Anschrift", anschrift(w, VERKAEUFER)],
    ["USt-IdNr.", w("BT-31")],
    ["Steuernummer", w("BT-32")],
    ["Registernummer", w("BT-30")],
    ["Ansprechpartner", verbunden([w("BT-41"), w("BT-42"), w("BT-43")])],
    ["Rechtliches", w("BT-33")],
  ]);

const kaeufer = (w: Wert) =>
  angaben([
    ["Name", w("BT-44")],
    ["Anschrift", anschrift(w, KAEUFER)],
    ["USt-IdNr.", w("BT-48")],
    ["Kundennummer", w("BT-46")],
    ["Ansprechpartner", verbunden([w("BT-56"), w("BT-57"), w("BT-58")])],
  ]);

const weitere = (w: Wert) =>
  [
    {
      titel: "Zahlungsempfänger",
      angaben: angaben([
        ["Name", w("BT-59")],
        ["Kennung", w("BT-60")],
      ]),
    },
    {
      titel: "Steuervertreter",
      angaben: angaben([
        ["Name", w("BT-62")],
        ["USt-IdNr.", w("BT-63")],
      ]),
    },
    {
      titel: "Lieferung an",
      angaben: angaben([
        ["Name", w("BT-70")],
        ["Anschrift", verbunden([w("BT-75"), w("BT-76"), verbunden([w("BT-78"), w("BT-77")], " "), w("BT-80")])],
      ]),
    },
  ].filter((t) => t.angaben.length > 0);

const SUMMEN = [
  ["Summe der Positionen", "BT-106"],
  ["Nachlässe", "BT-107"],
  ["Zuschläge", "BT-108"],
  ["Netto", "BT-109"],
  ["Umsatzsteuer", "BT-110"],
  ["Gesamt", "BT-112"],
  ["Schon bezahlt", "BT-113"],
  ["Rundung", "BT-114"],
  ["Zu zahlen", "BT-115"],
] as const;

/** Wirft EInvoiceParseError, wenn der Text keine E-Rechnung ist */
export function eRechnungAnsicht(xml: string): ERechnungAnsicht {
  const { root, attachments } = readEInvoiceDocument(xml);
  const w: Wert = (term) => wert(root, term);
  const waehrung = w("BT-5") ?? "EUR";
  const bezug = suche(root, "BG-3")
    .slice(0, HOECHSTENS_JE_LISTE)
    .map((k) => verbunden([wert(k, "BT-25"), datumText(wert(k, "BT-26"))], " vom "));
  const zahlweg = w("BT-81");
  const zeilen = suche(root, "BG-25");
  const erste = (term: string) => suche(root, term).slice(0, HOECHSTENS_JE_LISTE);
  return {
    titel: `${ARTEN[w("BT-3") ?? ""] ?? "Rechnung"} ${w("BT-1") ?? "ohne Nummer"}`,
    kopf: angaben([
      ["Rechnungsdatum", datumText(w("BT-2"))],
      ["Leistung", zeitraum(w("BT-73"), w("BT-74")) ?? datumText(w("BT-72"))],
      ["Fällig am", datumText(w("BT-9"))],
      ["Bestellnummer", w("BT-13")],
      ["Auftragsnummer", w("BT-14")],
      ["Vertrag", w("BT-12")],
      ["Projekt", w("BT-11")],
      ["Lieferschein", w("BT-16")],
      ["Referenz des Käufers", w("BT-10")],
      ["Bezieht sich auf", verbunden(bezug)],
    ]),
    verkaeufer: verkaeufer(w),
    kaeufer: kaeufer(w),
    weitere: weitere(w),
    zeilen: zeilen.slice(0, HOECHSTENS_ZEILEN).map((k) => zeile(k, waehrung)),
    weitereZeilen: Math.max(0, zeilen.length - HOECHSTENS_ZEILEN),
    nachlaesse: [
      ...erste("BG-20").map((k) => ({ text: wert(k, "BT-97") ?? "Nachlass", betrag: `-${betrag(wert(k, "BT-92"), waehrung)}` })),
      ...erste("BG-21").map((k) => ({ text: wert(k, "BT-104") ?? "Zuschlag", betrag: betrag(wert(k, "BT-99"), waehrung) })),
    ],
    steuern: erste("BG-23").map((k) => ({
      satz: satzText(wert(k, "BT-119"), wert(k, "BT-118")),
      netto: betrag(wert(k, "BT-116"), waehrung),
      steuer: betrag(wert(k, "BT-117"), waehrung),
      grund: wert(k, "BT-120") ?? wert(k, "BT-121") ?? "",
    })),
    summen: SUMMEN.flatMap(([name, term]) =>
      w(term) === undefined ? [] : [{ name, betrag: betrag(w(term), waehrung), stark: term === "BT-112" || term === "BT-115" }],
    ),
    zahlung: angaben([
      ["Zahlungsweg", w("BT-82") ?? (zahlweg && (ZAHLWEGE[zahlweg] ?? `Code ${zahlweg}`))],
      ["Kontoinhaber", w("BT-85")],
      ["IBAN", w("BT-84")],
      ["BIC", w("BT-86")],
      ["Verwendungszweck", w("BT-83")],
      ["Mandatsreferenz", w("BT-89")],
      ["Bedingungen", zahlungsbedingungen(w("BT-20"), waehrung)],
    ]),
    hinweise: erste("BT-22").flatMap((k) => (k.value ? [k.value.replace(/^#[A-Z]{3}#/, "")] : [])),
    anhaenge: attachments.slice(0, HOECHSTENS_JE_LISTE).map(anhang),
  };
}
