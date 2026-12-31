import { type Blatt, BLATT_GRENZEN, blattZahl, DEFAULT_BLATT, LOGO_SIZES, type LogoSize, SCHRIFT_BEREICHE, type SchriftBereich } from "@haben/core";
import type { Letterhead } from "../types.ts";

/* Was die Feinheiten des Blatts (packages/core/src/openbuch/blatt.ts) der Vorlage mitgeben: `look` und die Zeile über den Folgeseiten */

/** Größte Maße des Logos in mm: S, M oder L, mit eigener Größe in Prozent von M */
export function logoMasse(size: LogoSize, blatt: Blatt = DEFAULT_BLATT): { height: number; width: number } {
  const prozent = blattZahl(blatt, "logoProzent");
  if (prozent === null) return LOGO_SIZES[size];
  const zehntel = (wert: number) => Math.round((wert * prozent) / 10) / 10;
  return { height: zehntel(LOGO_SIZES.m.height), width: zehntel(LOGO_SIZES.m.width) };
}

/** Eigene Ränder oben und unten; leer, solange keiner gesetzt ist */
export function blattRaender(blatt: Blatt = DEFAULT_BLATT): object {
  const [oben, textAb, erste, folge] = (["randObenFolge", "textAb", "randUnten", "randUntenFolge"] as const).map((key) => blattZahl(blatt, key));
  const unten = erste ?? BLATT_GRENZEN.randUnten.leer;
  return {
    ...(oben === null ? {} : { marginTop: oben }),
    ...(textAb === null ? {} : { contentTop: textAb }),
    ...(erste === null && folge === null ? {} : { marginBottom: unten, marginBottomNext: folge ?? unten }),
  };
}

const IN_DER_TABELLE: ReadonlySet<SchriftBereich> = new Set(["tableHeader", "itemTitle"]);

/**
 * Größe eines Bereichs in Prozent. Kopfzeile und Bezeichnung stehen in der Tabelle, ihre Größe wirkt zusätzlich zu deren: Zusammen
 * bleiben sie zwischen 80 und 150 % der Größe im Layout, sonst wären sie nicht mehr zu lesen oder sprengten die Spalten.
 */
function schriftGroesse(blatt: Blatt, bereich: SchriftBereich): number {
  const { groesse } = blatt.schrift[bereich];
  if (!IN_DER_TABELLE.has(bereich) || groesse === 100) return groesse;
  const tabelle = blatt.schrift.table.groesse;
  return Math.round((Math.min(150, Math.max(80, (groesse * tabelle) / 100)) / tabelle) * 100);
}

/** Felder von look, die von den Vorgaben des Layouts abweichen; ohne eigene Wahl leer, bis auf keepRows */
export function blattLook(blatt: Blatt = DEFAULT_BLATT): object {
  const links = blattZahl(blatt, "anschriftLinks");
  const oben = blattZahl(blatt, "anschriftOben");
  const type = SCHRIFT_BEREICHE.flatMap((bereich) => {
    const { schnitt } = blatt.schrift[bereich];
    const groesse = schriftGroesse(blatt, bereich);
    return groesse === 100 && schnitt === "layout" ? [] : [[bereich, { size: groesse, weight: schnitt }] as const];
  });
  return {
    keepRows: blatt.zusammenhalten,
    ...(blatt.seitenzahl === "rechts" ? {} : { pageNumber: blatt.seitenzahl }),
    ...(links === null ? {} : { addressLeft: links }),
    ...(oben === null ? {} : { addressTop: oben }),
    ...(type.length === 0 ? {} : { type: Object.fromEntries(type) }),
  };
}

/** Trägt das Blatt Briefpapier? Was darauf steht, kann nur prüfen, wer es hochgeladen hat */
const mitBriefpapier = (letterhead: Letterhead) => Boolean(letterhead.background || letterhead.backgroundPdf);

/**
 * Ob die automatische Fußzeile die Anschrift der Firma nennt. Name und Anschrift müssen auf jede Rechnung (§ 14 Abs. 4 Nr. 1 UStG):
 * Ohne Briefpapier fällt sie nur weg, solange die Absenderzeile sie trägt.
 */
export function anschriftImFuss(letterhead: Letterhead): boolean {
  const blatt = letterhead.options?.blatt ?? DEFAULT_BLATT;
  return blatt.firmenanschrift || !(mitBriefpapier(letterhead) || blatt.absenderzeile);
}

/** Ob `teil` für sich in der Fußzeile steht; der Name in „www.muster.de“ oder „info@muster.de“ zählt nicht */
const stehtImFuss = (fuss: string, teil: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}@./-])${teil.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}(?![\\p{L}\\p{N}@-]|\\.[\\p{L}\\p{N}])`, "u").test(fuss);

/** Daten eines Blatts ohne Absenderzeile, wenn sie abgewählt ist und Name und Anschrift auf dem Briefpapier oder in der Fußzeile stehen */
export function mitAbsenderwahl<T extends object>(data: T, letterhead: Letterhead): T {
  if ((letterhead.options?.blatt ?? DEFAULT_BLATT).absenderzeile) return data;
  const { author, senderLine, footer } = data as { author?: unknown; senderLine?: unknown; footer?: unknown };
  if (typeof senderLine !== "string") return data;
  const fuss = Array.isArray(footer) ? footer.flat().join("\n") : "";
  const pflicht = [String(author ?? senderLine), ...senderLine.split(" · ").slice(-2)];
  return mitBriefpapier(letterhead) || pflicht.every((teil) => stehtImFuss(fuss, teil)) ? { ...data, senderLine: "" } : data;
}

/** Der Kopf der Folgeseite ist eine Zeile; auf der ersten Seite steht alles ungekürzt */
const gekuerzt = (text: string, zeichen: number) => (text.length > zeichen ? `${[...text].slice(0, zeichen - 1).join("")}…` : text);

/** „Rechnung 2026-001 · Muster GmbH“ über jeder Folgeseite */
export function folgekopfZeile(data: object, blatt: Blatt = DEFAULT_BLATT): { followHeader?: string } {
  const { docTitle, recipient } = data as { docTitle?: unknown; recipient?: unknown };
  if (!blatt.folgekopf || typeof docTitle !== "string") return {};
  const kunde: unknown = Array.isArray(recipient) ? recipient[0] : undefined;
  return { followHeader: [gekuerzt(docTitle, 60), gekuerzt(typeof kunde === "string" ? kunde : "", 50)].filter(Boolean).join(" · ") };
}
