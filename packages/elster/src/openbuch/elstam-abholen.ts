import { eigeneBloecke, type ElstamHinweis, type ElstamListe, parseAenderungsliste } from "../elstam.ts";
import { buildPostfachAnfrageXml, ELSTAM_LISTE, type PostfachXmlInput } from "../postfach.ts";

/*
 * Listen der ELStAM abholen: Sie liegen im ELSTER-Postfach als Datenart AenderungslisteDUe (Schnittstellenbeschreibung LAVENDEL
 * 2.0.1, Kap. 5), kommen über Otto und müssen danach bestätigt werden wie jeder Bescheid (postfach.ts).
 */

export const buildElstamAnfrageXml = (input: PostfachXmlInput): string => buildPostfachAnfrageXml(input, [ELSTAM_LISTE]);

/** Text der abgeholten Liste nach der Kodierung in ihrer XML-Deklaration; ELSTER liefert UTF-8 oder ISO-8859-15 */
export function elstamListeText(inhalt: Uint8Array): string {
  const kopf = new TextDecoder("latin1").decode(inhalt.subarray(0, 200));
  return new TextDecoder(/encoding=["']iso-8859-15?["']/i.test(kopf) ? "iso-8859-15" : "utf-8").decode(inhalt);
}

/** „202607002“ → Juli 2026, zweite Teilliste; null, wo die Nummer keine Rolle spielt (999999999) */
export function listenmonat(liste: Pick<ElstamListe, "laufendeNummer">): { monat: string; teil: number } | null {
  const m = /^(20\d{2})(0[1-9]|1[0-2])(\d{3})$/.exec(liste.laufendeNummer);
  return m ? { monat: `${m[1]}-${m[2]}`, teil: Number(m[3]) } : null;
}

/** Steht an einer Liste, die auch oder nur einen anderen Arbeitgeber nennt */
export const ANDERE_STEUERNUMMER: ElstamHinweis = {
  code: "andere-steuernummer",
  text: "Die Liste enthält Angaben zu einer anderen Steuernummer. OpenBuch hat sie verworfen.",
  typ: "INFORMATION",
};

/** Eine abgeholte Liste, schon ohne die Angaben zu anderen Arbeitgebern */
export interface EigeneListe {
  /** Nur der eigene Teil; leer, wenn es keinen gibt oder sich nicht sagen lässt, wem die Liste gehört */
  xml: string;
  liste: ElstamListe | null;
  /** Warum sie sich nicht lesen ließ */
  fehler: string | null;
}

export function eigeneListe(xml: string, steuernummern: readonly string[]): EigeneListe {
  const eigen = eigeneBloecke(xml, steuernummern);
  const { liste, fehler } = elstamListeLesen(eigen.xml);
  if (!liste || eigen.fremd === "nichts") return { xml: eigen.xml, liste, fehler };
  return { xml: eigen.fremd === "alles" ? "" : eigen.xml, liste: { ...liste, hinweise: [...liste.hinweise, ANDERE_STEUERNUMMER] }, fehler };
}

/** Liest eine abgeholte Liste; mit Meldung statt Liste, wenn sie sich nicht lesen lässt: Sie ist trotzdem abgeholt und zu bestätigen */
export function elstamListeLesen(xml: string): { liste: ElstamListe; fehler: null } | { liste: null; fehler: string } {
  try {
    return { liste: parseAenderungsliste(xml), fehler: null };
  } catch (error) {
    return { liste: null, fehler: error instanceof Error ? error.message : String(error) };
  }
}
