import { evaluateXPath, evaluateXPathToBoolean, evaluateXPathToNodes, type Options, parseScript, registerCustomXPathFunction } from "fontoxpath";
import { Document, type Element, type Node, parseXmlDocument } from "slimdom";

/*
 * Führt die amtlichen Prüfregeln für E-Rechnungen aus: die des CEN zu EN 16931 (EUPL 1.2) und die der KoSIT zur XRechnung
 * (Apache 2.0). Die Regeln in regeln/*.json sind die veröffentlichten Schematron-Dateien in anderem Format
 * (scripts/amtliche-regeln.ts). Nicht dabei ist die Prüfung gegen das XML-Schema.
 */

type Wert = [name: string, ausdruck: string];

interface Pruefung {
  id: string;
  /** `report` statt `assert`: meldet, wenn der Test wahr ist */
  meldetBeiWahr?: true;
  stufe: string;
  test: string;
  text: string;
}

export interface Regelwerk {
  fassung: string;
  namen: Record<string, string>;
  werte: Wert[];
  muster: { werte: Wert[]; regeln: { kontext: string; werte: Wert[]; pruefungen: Pruefung[] }[] }[];
}

/** Je Format (Wurzelelement und BT-24) die Schwere der Regeln, die die KoSIT anders einstuft als die Regel selbst */
export type Stufen = Record<string, Record<string, string>>;

export interface AmtlicherBefund {
  regel: string;
  stufe: "fehler" | "warnung" | "hinweis";
  /** Text der Regel im Original */
  text: string;
  sprache: "de" | "en";
  /** Gekürzte Pfade, etwa „SupplyChainTradeTransaction/IncludedSupplyChainTradeLineItem[2]“, höchstens HOECHSTENS_STELLEN */
  stellen: string[];
  anzahl: number;
}

const STUFE: Record<string, AmtlicherBefund["stufe"]> = { fatal: "fehler", error: "fehler", warning: "warnung", information: "hinweis" };
const HOECHSTENS_STELLEN = 5;
const NAMEN: Record<string, string> = { xs: "http://www.w3.org/2001/XMLSchema", u: "utils", xr: "xrechnung" };

/** Prüfziffer nach ISO 13616 wie in der Regel der KoSIT, mit ganzen Zahlen beliebiger Länge */
function ibanStimmt(roh: string): boolean {
  const iban = roh.replace(/\s/g, "");
  if (!/^[A-Z]{2}[0-9]{2}[a-zA-Z0-9]{0,30}$/.test(iban)) return false;
  const ziffern = [...`${iban.slice(4)}${iban.slice(0, 4)}`].map((z) => (z > "9" ? z.charCodeAt(0) - 55 : z)).join("");
  return BigInt(ziffern) % 97n === 1n;
}

// Die Funktionen, die die Regeln der KoSIT selbst mitbringen
registerCustomXPathFunction({ namespaceURI: "xrechnung", localName: "checkIBAN" }, ["xs:string"], "xs:boolean", (_, iban: string) => ibanStimmt(iban));
registerCustomXPathFunction(
  { namespaceURI: "utils", localName: "slack" },
  ["xs:decimal", "xs:decimal", "xs:decimal"],
  "xs:boolean",
  (_, soll: number, ist: number, spielraum: number) => soll + spielraum >= ist && soll - spielraum <= ist,
);
registerCustomXPathFunction({ namespaceURI: "utils", localName: "decimalOrZero" }, ["node()?"], "xs:decimal", (_, e: Element | null) =>
  Number(e?.textContent ?? 0),
);

const XQUERYX = "http://www.w3.org/2005/XQueryX";
const RECHNET = /sum\(|round\(| [*+-] | div /;
registerCustomXPathFunction({ namespaceURI: "utils", localName: "glatt" }, ["xs:numeric?"], "xs:decimal?", (_, n: number | null) =>
  n === null ? null : Number(n.toFixed(6)),
);

/**
 * fontoxpath rechnet Dezimalzahlen binär: 0,1 + 0,2 ist dort nicht 0,3. Dieselbe Regel, jedes Zwischenergebnis auf sechs Stellen
 * gerundet; damit wird nachgerechnet, bevor eine Summe als falsch gilt.
 */
function geglaettet(test: string, optionen: Options): Element {
  const doc = new Document();
  const skript = parseScript<Element>(test, optionen, doc);
  const rechnungen = ["addOp", "subtractOp", "multiplyOp", "divOp"].flatMap((name) => skript.getElementsByTagNameNS(XQUERYX, name));
  const summen = skript.getElementsByTagNameNS(XQUERYX, "functionCallExpr").filter((f) => f.firstElementChild?.textContent === "sum");
  for (const e of [...rechnungen, ...summen]) {
    const huelle = doc.createElementNS(XQUERYX, "xqx:functionCallExpr");
    const name = huelle.appendChild(doc.createElementNS(XQUERYX, "xqx:functionName"));
    name.setAttributeNS(XQUERYX, "xqx:URI", "utils");
    name.append("glatt");
    e.replaceWith(huelle);
    huelle.appendChild(doc.createElementNS(XQUERYX, "xqx:arguments")).append(e);
  }
  return skript;
}

/** Setzt die Werte (`let`) voran, die der Ausdruck braucht, auch über andere Werte */
function mitWerten(ausdruck: string, werte: readonly Wert[]): string {
  return werte.reduceRight(
    (rest, [name, wert]) => (new RegExp(`\\$${name}(?![\\w-])`).test(rest) ? `let $${name} := (${wert}) return (${rest})` : rest),
    ausdruck,
  );
}

/** Zerlegt `a | b[c | d]` in `a` und `b[c | d]` */
function alternativen(kontext: string): string[] {
  const teile = [""];
  // let: Tiefe der Klammern beim Durchlesen
  let tiefe = 0;
  // let: Das offene Anführungszeichen
  let zeichen = "";
  for (const c of kontext) {
    if (zeichen) zeichen = c === zeichen ? "" : zeichen;
    else if (c === "'" || c === '"') zeichen = c;
    else if (c === "[" || c === "(") tiefe++;
    else if (c === "]" || c === ")") tiefe--;
    if (c === "|" && tiefe === 0 && !zeichen) teile.push("");
    else teile[teile.length - 1] += c;
  }
  return teile.map((t) => t.trim());
}

/** Der Kontext einer Regel ist ein Muster wie in XSLT: Er gilt überall im Dokument */
const ueberall = (kontext: string) =>
  alternativen(kontext)
    .map((t) => (t.startsWith("/") ? t : `//${t}`))
    .join(" | ");

function stelle(node: Node): string {
  const { parentElement, localName } = node as Element;
  if (!parentElement) return "";
  const platz = parentElement.children.filter((k) => k.localName === localName).indexOf(node as Element) + 1;
  const schritt = platz > 1 ? `${localName}[${platz}]` : localName;
  const davor = stelle(parentElement);
  return davor ? `${davor}/${schritt}` : schritt;
}

type Verstoss = Pick<AmtlicherBefund, "regel" | "stufe" | "text"> & { stelle: string };

/** Das meldete sonst die Prüfung gegen das XML-Schema; ohne diesen Befund fiele die Regel still aus */
const falscherTyp = (node: Node): Verstoss => ({
  regel: "XML-Schema",
  stufe: "fehler",
  text: "Ein Wert hat ein falsches Format, etwa Text statt einer Zahl. Einige Regeln ließen sich deshalb nicht prüfen.",
  stelle: stelle(node),
});

function wende(doc: Document, { namen, werte, muster }: Regelwerk, eigeneStufen: Record<string, string>): Verstoss[] {
  const optionen: Options = {
    language: evaluateXPath.XPATH_3_1_LANGUAGE,
    namespaceResolver: (prefix) => namen[prefix] ?? NAMEN[prefix] ?? null,
  };
  const trifft = (kontext: string, bekannt: readonly Wert[]): Node[] | null => {
    try {
      return evaluateXPathToNodes<Node>(mitWerten(ueberall(kontext), bekannt), doc, null, null, optionen);
    } catch {
      return null;
    }
  };
  const pruefe = (p: Pruefung, k: Node, bekannt: readonly Wert[]): Verstoss[] => {
    const test = mitWerten(p.test, bekannt);
    const meldet = (ausdruck: string | Element) => evaluateXPathToBoolean(ausdruck, k, null, null, optionen) === (p.meldetBeiWahr ?? false);
    try {
      if (!meldet(test) || (RECHNET.test(test) && !meldet(geglaettet(test, optionen)))) return [];
      return [{ regel: p.id, stufe: STUFE[eigeneStufen[p.id] ?? p.stufe] ?? "fehler", text: p.text, stelle: stelle(k) }];
    } catch {
      return [falscherTyp(k)];
    }
  };
  return muster.flatMap((m) => {
    // Je Muster zählt für einen Knoten nur die erste passende Regel (ISO/IEC 19757-3)
    const erledigt = new Set<Node>();
    const bekannt = [...werte, ...m.werte];
    return m.regeln.flatMap((regel) => {
      const knoten = trifft(regel.kontext, bekannt)?.filter((k) => !erledigt.has(k));
      if (!knoten) return [falscherTyp(doc)];
      for (const k of knoten) erledigt.add(k);
      return knoten.flatMap((k) => regel.pruefungen.flatMap((p) => pruefe(p, k, [...bekannt, ...regel.werte])));
    });
  });
}

/** Eine Regel, die an vielen Stellen verletzt ist, steht einmal in der Liste */
function jeRegel(verstoesse: readonly Verstoss[]): AmtlicherBefund[] {
  return [...new Set(verstoesse.map((v) => v.regel))].map((regel) => {
    const gruppe = verstoesse.filter((v) => v.regel === regel);
    const { stelle: _, ...erster } = gruppe[0]!;
    const stellen = [...new Set(gruppe.map((v) => v.stelle))];
    // Die Regeln des CEN und die von Peppol übernommenen sind englisch
    const sprache = /^(BR-DE|BR-TMP|XML)/.test(erster.regel) && !/\b(the|This)\b/.test(erster.text) ? "de" : "en";
    return { ...erster, sprache, stellen: stellen.slice(0, HOECHSTENS_STELLEN), anzahl: stellen.length };
  });
}

const lade = async (datei: Promise<{ default: unknown }>) => (await datei).default as Regelwerk;
const REGELN = {
  cii: { cen: () => lade(import("./regeln/en16931-cii.json")), kosit: () => lade(import("./regeln/xrechnung-cii.json")) },
  ubl: { cen: () => lade(import("./regeln/en16931-ubl.json")), kosit: () => lade(import("./regeln/xrechnung-ubl.json")) },
};

const PROFIL = "string((//*[local-name() = 'GuidelineSpecifiedDocumentContextParameter']/*[local-name() = 'ID'], /*/*[local-name() = 'CustomizationID'])[1])";

/**
 * Befunde nach den amtlichen Regeln; null, wenn sie für das Format der Datei nicht gemacht sind: ZUGFeRD EXTENDED erweitert
 * EN 16931 und folgt eigenen Regeln, die Vorstufen ohne Positionen sind keine E-Rechnung.
 */
export async function pruefeAmtlich(xml: string): Promise<AmtlicherBefund[] | null> {
  const doc = parseXmlDocument(xml);
  const wurzel = doc.documentElement?.localName ?? "";
  const profil = evaluateXPath(PROFIL, doc, null, null, evaluateXPath.STRING_TYPE).trim();
  const syntax = wurzel === "CrossIndustryInvoice" ? "cii" : wurzel === "Invoice" || wurzel === "CreditNote" ? "ubl" : null;
  if (!syntax || !/^urn:cen\.eu:en16931:2017/.test(profil) || /factur-x\.eu:1p0:extended|zugferd\.de:2p0:extended/.test(profil)) return null;
  const { cen, kosit } = REGELN[syntax];
  const stufen = ((await import("./regeln/stufen.json")).default as Stufen)[`${wurzel} ${profil}`];
  return jeRegel([...wende(doc, await cen(), stufen ?? {}), ...(stufen ? wende(doc, await kosit(), stufen) : [])]);
}
