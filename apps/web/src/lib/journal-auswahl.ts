import { type CentRange, germanDay, inCentRange, parseEuroSearchRange, type TaxCode, wirtschaftsjahrNummer, type Zeitraum } from "@haben/core";
import { z } from "zod/mini";
import { auswahl } from "./bwa-auswahl.ts";
import { JOURNAL_SOURCE, type JournalSource } from "./journal-herkunft.ts";
import { textInAdresse } from "./text-in-adresse.ts";
import { suchform, suchformNadel } from "./volltext.ts";

/*
 * Auswahl des Journals in der Adresse, für die Seite und ihre Dateien (/api/buchungen/<format>) gleich: Zeitraum, Datumsart und die Filter
 * über der Liste. `jahr` und `monat` ohne `zeitraum` ist ein Kalendermonat, so verlinken Rechnung, Beleg und Umsatz auf ihre Buchung.
 */

/** Ziffern im Feld „Kontonummer“ */
export const KONTO_STELLEN = 8;

/** Steuer einer Buchung, zusammengefasst aus den Schlüsseln ihrer Zeilen (posting-tax-code.ts) */
export const JOURNAL_STEUER = {
  "19": { label: "19 %", codes: ["USt19", "VSt19", "IGE19"] },
  "7": { label: "7 %", codes: ["USt7", "VSt7", "IGE7"] },
  andere: { label: "Anderer Satz", codes: ["USt16", "USt5", "VSt16", "VSt5", "VStAndere", "IGE16", "IGE5", "EUSt"] },
  "13b": { label: "§ 13b UStG", codes: ["RC", "RC13bBau", "RC13bEU", "RC13bDrittland", "RC13bInland", "VSt13b"] },
  eu: { label: "EU-Erwerb", codes: ["IGE19", "IGE7", "IGE16", "IGE5", "VStIGE"] },
  frei: {
    label: "0 % und steuerfrei",
    codes: ["USt0", "frei", "Drittland", "NichtSteuerbar", "Steuerfrei", "KU", "IGL", "Ausfuhr", "SteuerfreiVSt", "keineVSt"],
  },
  ohne: { label: "Ohne Steuerschlüssel", codes: [] },
} as const satisfies Record<string, { label: string; codes: readonly TaxCode[] }>;
export type JournalSteuer = keyof typeof JOURNAL_STEUER;

/** Das Journal zeigt auch vertippte Jahre, damit sich eine solche Buchung stornieren lässt; ein Jahr 0 kennt Postgres nicht */
export const journalTag = z.iso.date().check(z.refine((tag) => tag >= "0001-01-01"));

export const journalSuche = z.object({
  jahr: z.optional(z.int().check(z.minimum(1), z.maximum(9999))),
  monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2])|frei)$/))),
  von: z.optional(journalTag),
  bis: z.optional(journalTag),
  /** Statt des Buchungstags das Leistungsdatum von Rechnung und Beleg */
  nach: z.optional(z.literal("leistung")),
  /** Filter über der Liste (DESIGN.md › Filter über Listen); sie laden nichts neu */
  herkunft: z.optional(z.enum(Object.keys(JOURNAL_SOURCE) as [JournalSource, ...JournalSource[]])),
  steuer: z.optional(
    z.pipe(z.pipe(z.union([z.string(), z.number()]), z.transform(String)), z.enum(Object.keys(JOURNAL_STEUER) as [JournalSteuer, ...JournalSteuer[]])),
  ),
  konto: z.optional(textInAdresse(z.string().check(z.regex(new RegExp(`^\\d{1,${KONTO_STELLEN}}$`))))),
  betrag: z.optional(textInAdresse(z.string().check(z.maxLength(40)))),
  // Ohne Längengrenze wie in Bank und Belegen: Das Suchfeld nimmt jeden Text, gefiltert wird nur im Browser
  suche: z.optional(textInAdresse(z.string())),
});
export type JournalSuche = z.infer<typeof journalSuche>;
type JournalFilterwerte = Pick<JournalSuche, "herkunft" | "steuer" | "konto" | "betrag" | "suche">;

export interface JournalWahl {
  /** Wirtschaftsjahr der Auswahl im Seitenkopf */
  jahr: number;
  art: string;
  zeitraum: Zeitraum;
}

/** Ein Jahr vor 1000 braucht vier Stellen, sonst liest Postgres „26-11-01“ als 2026 */
const vierstellig = (tag: string) => tag.padStart(10, "0");

/** Erster und letzter Tag eines Kalendermonats */
export function kalendermonat(jahr: number, monat: number): Zeitraum {
  const anfang = `${String(jahr).padStart(4, "0")}-${String(monat).padStart(2, "0")}-`;
  return { von: `${anfang}01`, bis: `${anfang}${new Date(Date.UTC(jahr, monat, 0)).getUTCDate()}` };
}

export function journalWahl(s: JournalSuche, beginnMonat: number, now = new Date()): JournalWahl {
  if (s.zeitraum) {
    const { jahr, art, zeitraum } = auswahl({ jahr: s.jahr, zeitraum: s.zeitraum, von: s.von, bis: s.bis }, beginnMonat, now);
    return { jahr, art, zeitraum: { von: vierstellig(zeitraum.von), bis: vierstellig(zeitraum.bis) } };
  }
  const [heuteJahr, heuteMonat] = germanDay(now).split("-").map(Number) as [number, number];
  const month = s.monat ?? heuteMonat;
  const zeitraum = kalendermonat(s.jahr ?? heuteJahr, month);
  return { jahr: wirtschaftsjahrNummer(zeitraum.von, beginnMonat), art: `m${month}`, zeitraum };
}

/**
 * Filter der Buchungsliste für den Suchtext (#3447): Buchungstext und Kontonamen ohne Punkt, Bindestrich, Leerzeichen
 * und Akzent („ABC“ findet „A.B.C.“, „Muller“ findet „Müller“). Bei Datum, Betrag und einer Eingabe ohne Buchstaben
 * und Ziffern (etwa nur „.“) bleibt es beim wörtlichen Vergleich; ein leeres Feld lässt alles stehen.
 */
export function journalPasst(text: string, kontonamen: readonly string[], query: string): boolean {
  const nadel = suchformNadel(query);
  if (nadel !== null) return suchform(text).includes(nadel) || kontonamen.some((name) => suchform(name).includes(nadel));
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return text.toLowerCase().includes(q) || kontonamen.some((name) => name.toLowerCase().includes(q));
}

/** „119“, „119,50“, „100-500“, „ab 100“ oder „bis 500“ als Bereich in Cent; null, wenn die Eingabe kein Betrag ist */
export function betragsbereich(eingabe: string): CentRange | null {
  const text = eingabe.trim();
  const spanne = /^(\S.*?)\s*(?:-|–|bis)\s*(\d.*)$/.exec(text);
  const ab = /^(?:ab|>=?|über)\s*(\d.*)$/i.exec(text);
  const bis = /^(?:bis|<=?|unter)\s*(\d.*)$/i.exec(text);
  const lies = (wert: string) => parseEuroSearchRange(wert, Number.MAX_SAFE_INTEGER);
  if (ab) {
    const von = lies(ab[1]!);
    return von && { min: von.min, max: Number.MAX_SAFE_INTEGER };
  }
  if (bis) {
    const ende = lies(bis[1]!);
    return ende && { min: 0, max: ende.max };
  }
  if (spanne) {
    const [von, ende] = [lies(spanne[1]!), lies(spanne[2]!)];
    return von && ende && von.min <= ende.max ? { min: von.min, max: ende.max } : null;
  }
  return lies(text);
}

interface Buchung {
  description: string;
  sourceType: string;
  betrag: number;
  lines: readonly { account: string; name: string; debit: number; credit: number; taxCode: string | null }[];
}

/** Buchungen zu den Filtern über der Liste; ein Betrag trifft die Buchung oder eine ihrer Zeilen (brutto und netto) */
export function journalTreffer<B extends Buchung>(buchungen: readonly B[], { herkunft, steuer, konto, betrag, suche = "" }: JournalFilterwerte): B[] {
  const bereich = betrag?.trim() ? betragsbereich(betrag) : undefined;
  const codes: readonly string[] | null = steuer ? JOURNAL_STEUER[steuer].codes : null;
  return buchungen.filter(
    (b) =>
      (!herkunft || b.sourceType === herkunft) &&
      (!konto || b.lines.some((l) => l.account.startsWith(konto))) &&
      (codes === null || (steuer === "ohne" ? b.lines.every((l) => !l.taxCode) : b.lines.some((l) => l.taxCode && codes.includes(l.taxCode)))) &&
      (bereich === undefined ||
        (bereich !== null && (inCentRange(bereich, Math.abs(b.betrag)) || b.lines.some((l) => inCentRange(bereich, l.debit || l.credit))))) &&
      journalPasst(
        b.description,
        b.lines.map((l) => l.name),
        suche,
      ),
  );
}

/** Adresse der Datei für die gezeigte Auswahl; der Zeitraum steht als Tage darin */
export function journalAdresse(format: "csv" | "pdf", { zeitraum }: JournalWahl, { herkunft, steuer, konto, betrag, suche, nach }: JournalSuche): string {
  const werte = { zeitraum: "frei", ...zeitraum, nach, herkunft, steuer, konto, betrag, suche };
  return `/api/buchungen/${format}?${new URLSearchParams(Object.entries(werte).flatMap(([key, wert]) => (wert ? [[key, wert]] : [])))}`;
}
