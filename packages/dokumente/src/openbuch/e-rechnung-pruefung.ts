import { readEInvoiceDocument } from "@speicherstadt/einvoice/read-document";
import type { Knoten } from "./e-rechnung-baum.ts";
import { suche, wert, zahlVon } from "./e-rechnung-baum.ts";
import { codeBefunde } from "./e-rechnung-regeln-codes.ts";
import { pflichtBefunde } from "./e-rechnung-regeln-pflicht.ts";
import { rechenBefunde } from "./e-rechnung-regeln-rechnen.ts";

/*
 * Prüfung einer eingegangenen E-Rechnung mit eigenen Regeln nach EN 16931-1 und XRechnung 3.0. Die Kürzel sind die der
 * Norm (BR-…) und der KoSIT (BR-DE-…), damit der Lieferant sie wiederfindet; die Texte sind unsere. Was die amtlichen Regeln
 * darüber hinaus finden, kommt aus amtliche-regeln.ts dazu.
 */

export type BefundStufe = "fehler" | "warnung" | "hinweis";
export type BefundGruppe = "lesbar" | "pflichtangaben" | "rechnung" | "codes" | "amtlich";

export interface Befund {
  regel: string;
  stufe: BefundStufe;
  gruppe: BefundGruppe;
  /** Name der Angabe, bei einer Position mit ihrer Nummer */
  feld: string;
  /** Was in der Datei steht; leer, wenn die Angabe fehlt */
  wert: string;
  text: string;
  tun: string;
  /**
   * Eine Angabe nach § 14 Abs. 4 UStG fehlt oder ist falsch. Ohne sie ist der Vorsteuerabzug unsicher (§ 15 Abs. 1 Satz 1
   * Nr. 1 UStG); ein Verstoß nur gegen das Format berührt ihn nicht.
   */
  vorsteuer: boolean;
  /** Sprache von `text`, wenn er nicht deutsch ist: Die Regeln des CEN gibt es nur auf Englisch */
  sprache?: "en";
}

/** Steigt mit jeder Änderung an den Regeln: Gespeicherte Ergebnisse älterer Fassungen prüft die App neu */
export const PRUEFUNG_FASSUNG = 1;

export interface Rechnungsfall {
  root: Knoten;
  waehrung: string;
  xrechnung: boolean;
  /** Bis 250 € brutto genügen weniger Angaben (§ 33 UStDV) */
  kleinbetrag: boolean;
  zeilen: Knoten[];
  steuern: Knoten[];
}

/** Mehr Positionen oder Steuersätze prüft und zeigt OpenBuch nicht: Eine Datei von außen darf die App nicht beschäftigen */
const HOECHSTENS_ZEILEN = 10_000;
const HOECHSTENS_STEUERN = 100;
/** Je Regel; derselbe Fehler an tausend Positionen hilft niemandem weiter */
const HOECHSTENS_JE_REGEL = 20;

const GRUPPEN: readonly BefundGruppe[] = ["lesbar", "pflichtangaben", "rechnung", "codes"];
const STUFEN: readonly BefundStufe[] = ["fehler", "warnung", "hinweis"];

/** Vorstufen von ZUGFeRD ohne Positionen und ZUGFeRD 1.0 sind keine E-Rechnung nach § 14 Abs. 1 Satz 3 UStG */
function profilBefunde(root: Knoten): Befund[] {
  const profil = wert(root, "BT-24") ?? "";
  const zuWenig = root.name === "CrossIndustryDocument" ? "ZUGFeRD 1.0" : /:minimum$/i.test(profil) ? "MINIMUM" : /:basicwl$/i.test(profil) ? "BASIC WL" : null;
  if (!zuWenig) return [];
  return [
    {
      regel: "Profil",
      stufe: "fehler",
      gruppe: "lesbar",
      feld: "Format der Datei",
      wert: zuWenig,
      text: `Das Format ${zuWenig} enthält nicht alle Angaben und gilt nicht als E-Rechnung.`,
      tun: "Bitte den Lieferanten um eine Rechnung im Profil EN 16931 oder als XRechnung.",
      vorsteuer: false,
    },
  ];
}

const nichtLesbar = (grund: string): Befund => ({
  regel: "XML",
  stufe: "fehler",
  gruppe: "lesbar",
  feld: "Datei",
  wert: "",
  text: `OpenBuch kann die Datei nicht als E-Rechnung lesen: ${grund.replace(/\.$/, "")}.`,
  tun: "Bitte den Lieferanten, die Rechnung neu zu erzeugen und noch einmal zu schicken.",
  vorsteuer: true,
});

const zuUmfangreich = (zeilen: number, steuern: number): Befund => ({
  regel: "Umfang",
  stufe: "warnung",
  gruppe: "lesbar",
  feld: "Datei",
  wert: `${zeilen} Positionen, ${steuern} Steuersätze`,
  text: "Die Rechnung ist zu umfangreich, OpenBuch prüft sie nicht.",
  tun: "Vergleiche die Beträge selbst mit der Datei, bevor du buchst.",
  vorsteuer: false,
});

/** Von jeder Regel die ersten Stellen; an der letzten steht, wie viele fehlen */
function jeRegelBegrenzt(befunde: readonly Befund[]): Befund[] {
  const jeRegel = new Map<string, Befund[]>();
  for (const befund of befunde) {
    const gleiche = jeRegel.get(befund.regel);
    if (gleiche) gleiche.push(befund);
    else jeRegel.set(befund.regel, [befund]);
  }
  return [...jeRegel.values()].flatMap((gleiche) => {
    if (gleiche.length <= HOECHSTENS_JE_REGEL) return gleiche;
    const letzter = gleiche[HOECHSTENS_JE_REGEL - 1]!;
    return [...gleiche.slice(0, HOECHSTENS_JE_REGEL - 1), { ...letzter, feld: `${letzter.feld} und ${gleiche.length - HOECHSTENS_JE_REGEL} weitere Stellen` }];
  });
}

/** Befunde nach Gruppe und Schwere sortiert; leer heißt: nichts zu beanstanden */
export function pruefeERechnung(xml: string): Befund[] {
  const gelesen = lese(xml);
  if ("befund" in gelesen) return [gelesen.befund];
  const { root } = gelesen;
  const profil = profilBefunde(root);
  // Ein Profil ohne Positionen verstößt gegen fast jede Regel; die eine Ursache sagt mehr als dreißig Folgen
  if (profil.length > 0) return profil;
  const brutto = zahlVon(root, "BT-112");
  const waehrung = wert(root, "BT-5") ?? "EUR";
  const fall: Rechnungsfall = {
    root,
    waehrung,
    xrechnung: /xrechnung/i.test(wert(root, "BT-24") ?? ""),
    kleinbetrag: waehrung === "EUR" && brutto !== undefined && brutto <= 250n * 10n ** 10n && brutto >= -250n * 10n ** 10n,
    zeilen: suche(root, "BG-25"),
    steuern: suche(root, "BG-23"),
  };
  if (fall.zeilen.length > HOECHSTENS_ZEILEN || fall.steuern.length > HOECHSTENS_STEUERN) return [zuUmfangreich(fall.zeilen.length, fall.steuern.length)];
  return jeRegelBegrenzt([...pflichtBefunde(fall), ...rechenBefunde(fall), ...codeBefunde(fall)]).sort(
    (a, b) => GRUPPEN.indexOf(a.gruppe) - GRUPPEN.indexOf(b.gruppe) || STUFEN.indexOf(a.stufe) - STUFEN.indexOf(b.stufe),
  );
}

function lese(xml: string): { root: Knoten } | { befund: Befund } {
  try {
    return { root: readEInvoiceDocument(xml).root };
  } catch (error) {
    return { befund: nichtLesbar(error instanceof Error ? error.message : "unbekannter Fehler") };
  }
}

export interface ERechnungGelesen {
  /** E-Mail des Ansprechpartners beim Lieferanten (BG-6), für die Bitte um Korrektur */
  ansprechpartner: string | null;
  befunde: Befund[];
}

/** Prüfung und Ansprechpartner zusammen, für den eigenen Prozess der App */
export function eRechnungLesen(xml: string): ERechnungGelesen {
  const gelesen = lese(xml);
  const angaben = "root" in gelesen ? ["BT-43", "BT-42", "BT-41"].map((term) => wert(gelesen.root, term)) : [];
  return { ansprechpartner: angaben.find((angabe) => angabe?.includes("@")) ?? null, befunde: pruefeERechnung(xml) };
}
