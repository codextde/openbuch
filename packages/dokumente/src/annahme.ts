import { PDFDocument, PDFName } from "pdf-lib";
import { formatDate } from "./format.ts";
import { texts, type Language } from "./i18n.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";

/*
 * Seite über die Annahme eines Angebots, online oder mit Unterschrift vor Ort, und ein Rechtstext (AGB,
 * Widerrufsbelehrung) als eigenes Blatt für die Bestätigung per E-Mail. Beide als PDF/A-3b ohne Briefpapier;
 * templates/annahme.typ und templates/rechtstext.typ setzen. Eingaben bleiben Text, nie Typst-Quelltext.
 */

/** Unterschrift als Linienzüge in einem Feld von `breite` mal `hoehe`; jeder Punkt liegt darin */
export interface Unterschrift {
  breite: number;
  hoehe: number;
  striche: [number, number][][];
}

export interface Annahme {
  sprache: Language;
  angebot: { nummer: string; datum: string; pruefwert: string };
  verkaeufer: string;
  kunde: string;
  name: string;
  ort: string;
  /** Zeitpunkt in Deutschland, fertig formatiert */
  zeitpunkt: string;
  tag: string;
  weg: "online" | "vor_ort";
  ip: string;
  /** Beauftragte Positionen nach der Auswahl */
  positionen: { nummer: string; text: string; betrag: string }[];
  summen: { label: string; betrag: string }[];
  /** Rechtstexte, die vorlagen, mit ihrer Fassung */
  rechtstexte: { label: string; fassung: string }[];
  sofortBeginnen: boolean;
  privat: boolean;
  unterschrift: Unterschrift | null;
}

const TEXTE = {
  de: {
    title: "Annahme des Angebots",
    statement: (nummer: string, datum: string) => `Ich nehme das Angebot ${nummer} vom ${datum} verbindlich an.`,
    paid: "Ich bestelle damit zahlungspflichtig.",
    seller: "Anbieter",
    customer: "Kunde",
    name: "Angenommen von",
    place: "Ort",
    time: "Zeitpunkt",
    way: "Weg",
    ways: { online: "online über den Kundenlink", vor_ort: "mit Unterschrift vor Ort" },
    ip: "IP-Adresse",
    legal: "Lag vor",
    items: "Beauftragte Positionen",
    earlyStart:
      "Ich verlange ausdrücklich, dass vor Ablauf der Widerrufsfrist mit der Leistung begonnen wird. Mir ist bekannt, dass mein Widerrufsrecht bei Dienstleistungen mit vollständiger Vertragserfüllung erlischt und dass ich bei einem Widerruf vorher die bis dahin erbrachte Leistung bezahle.",
    signature: "Unterschrift",
    hash: "SHA-256 des Angebots",
    sheet: (nummer: string) => `Annahme zum Angebot ${nummer}`,
  },
  en: {
    title: "Acceptance of the quote",
    statement: (nummer: string, datum: string) => `I hereby accept quote ${nummer} dated ${datum} as binding.`,
    paid: "This order obliges me to pay.",
    seller: "Seller",
    customer: "Customer",
    name: "Accepted by",
    place: "Place",
    time: "Time",
    way: "Channel",
    ways: { online: "online via the customer link", vor_ort: "signed in person" },
    ip: "IP address",
    legal: "Provided",
    items: "Items ordered",
    earlyStart:
      "I expressly request that the service begins before the withdrawal period ends. I understand that for services my right of withdrawal expires once the contract has been fully performed, and that if I withdraw earlier I pay for what has been provided up to then.",
    signature: "Signature",
    hash: "SHA-256 of the quote",
    sheet: (nummer: string) => `Acceptance of quote ${nummer}`,
  },
} as const;

/** Anteil einer Koordinate am Feld, auf drei Stellen; die Vorlage rechnet ihn auf die Größe im Blatt um */
const anteil = (wert: number, ganzes: number) => Math.round((Math.min(Math.max(wert, 0), ganzes) / ganzes) * 1000) / 1000;

export function annahmePdfData(a: Annahme) {
  const w = TEXTE[a.sprache];
  const t = texts(a.sprache);
  const kunde = printableText(a.kunde);
  return {
    docTitle: w.sheet(a.angebot.nummer),
    author: printableText(a.verkaeufer),
    lang: a.sprache,
    title: w.title,
    statement: `${w.statement(a.angebot.nummer, t.date(a.angebot.datum))}${a.privat ? ` ${w.paid}` : ""}`,
    rows: [
      { label: w.seller, value: printableText(a.verkaeufer) },
      { label: w.customer, value: kunde },
      { label: w.name, value: printableText(a.name) },
      ...(a.ort ? [{ label: w.place, value: printableText(a.ort) }] : []),
      { label: w.time, value: a.zeitpunkt },
      { label: w.way, value: w.ways[a.weg] },
      ...(a.ip ? [{ label: w.ip, value: a.ip }] : []),
      ...a.rechtstexte.map((r) => ({ label: w.legal, value: `${r.label} (${r.fassung})` })),
    ],
    itemsTitle: w.items,
    items: a.positionen.map((p) => ({ number: p.nummer, text: printableText(p.text), amount: p.betrag })),
    totals: a.summen.map((s) => ({ label: s.label, amount: s.betrag })),
    earlyStart: a.sofortBeginnen ? w.earlyStart : null,
    signature: a.unterschrift
      ? {
          label: `${w.signature}: ${printableText(a.name)}`,
          ratio: anteil(a.unterschrift.hoehe, a.unterschrift.breite),
          strokes: a.unterschrift.striche.map((strich) => strich.map(([x, y]) => [anteil(x, a.unterschrift!.breite), anteil(y, a.unterschrift!.hoehe)])),
        }
      : null,
    hash: `${w.hash}: ${a.angebot.pruefwert}`,
  };
}

export const buildAnnahmePdf = (a: Annahme): Promise<Uint8Array> => renderBlattPdf("annahme.typ", annahmePdfData(a), a.tag, "Annahme", {});

/** Das festgeschriebene Angebot unverändert mit der Annahme dahinter; das Original bleibt für sich im Speicher */
export async function angebotMitAnnahme(angebot: Uint8Array, a: Annahme): Promise<Uint8Array> {
  const doc = await PDFDocument.load(angebot, { updateMetadata: false });
  const annahme = await PDFDocument.load(await buildAnnahmePdf(a), { updateMetadata: false });
  for (const seite of await doc.copyPages(annahme, annahme.getPageIndices())) {
    // Die Auszeichnung der Seite verweist auf den Strukturbaum ihres eigenen Dokuments
    seite.node.delete(PDFName.of("StructParents"));
    doc.addPage(seite);
  }
  return doc.save({ addDefaultPage: false });
}

export interface Rechtstext {
  titel: string;
  firma: string;
  fassung: string;
  text: string;
  tag: string;
}

/** Ein kurzer Absatz ohne Punkt am Ende gilt als Zwischenüberschrift */
const istUeberschrift = (absatz: string) => !absatz.includes("\n") && absatz.length <= 60 && !/[.:;,!?…)]$/.test(absatz);

export function rechtstextPdfData(r: Rechtstext) {
  return {
    docTitle: `${r.titel} ${printableText(r.firma)}`.trim(),
    author: printableText(r.firma),
    title: r.titel,
    company: printableText(r.firma),
    paragraphs: r.text
      .split(/\n{2,}/)
      .map((absatz) => absatz.trim())
      .filter(Boolean)
      .map((absatz) => ({ heading: istUeberschrift(absatz), lines: absatz.split("\n").map((zeile) => printableText(zeile)) })),
    version: `${r.fassung}, ${formatDate(r.tag)}`,
  };
}

export const buildRechtstextPdf = (r: Rechtstext): Promise<Uint8Array> => renderBlattPdf("rechtstext.typ", rechtstextPdfData(r), r.tag, "Rechtstext", {});
