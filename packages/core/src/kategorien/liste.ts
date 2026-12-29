import { toCsv } from "../money.ts";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, type Kontenrahmen } from "../kontenplan.ts";
import { KATEGORIE_HILFE } from "./hilfe.ts";

/** Eine Kategorie der Liste „Alle Kategorien“ */
export interface KategorieZeile {
  gruppe: string;
  label: string;
  /** Konto in beiden Kontenrahmen; „je Art“ beim Anlagegut */
  SKR03: string;
  SKR04: string;
  was: string;
  beispiele: string;
  nicht: string;
  ust: string;
  /** Zeile der Anlage EÜR; leer, wenn die Kategorie keine Betriebsausgabe ist */
  euer: string;
}

export interface KategorieListe {
  firma: string;
  kontenrahmen: Kontenrahmen;
  stand: string;
  zeilen: KategorieZeile[];
}

/** Alle Ausgabenkategorien in der Reihenfolge der Auswahl; Gruppen und Zeilen der Anlage EÜR gibt der Aufrufer */
export function kategorieZeilen(
  rang: (kategorie: string) => number,
  gruppe: (kategorie: string) => string,
  euer: Readonly<Record<string, string>>,
): KategorieZeile[] {
  return [...EXPENSE_CATEGORY_KEYS]
    .sort((a, b) => rang(a) - rang(b))
    .map((kategorie) => {
      const { label, SKR03, SKR04 } = EXPENSE_CATEGORIES[kategorie];
      const { was, beispiele, nicht = "", ust } = KATEGORIE_HILFE[kategorie];
      // Das Anlagegut bucht auf das Konto der Anlagenart, die Nummer im Steckbrief ist nur eines davon
      const konto = kategorie === "anlage" ? { SKR03: "je Art", SKR04: "je Art" } : { SKR03, SKR04 };
      return { gruppe: gruppe(kategorie), label, ...konto, was, beispiele: beispiele.join("; "), nicht, ust, euer: euer[kategorie] ?? "" };
    });
}

export function kategorienToCsv(zeilen: readonly KategorieZeile[]): string {
  return toCsv([
    ["Gruppe", "Kategorie", "Konto SKR03", "Konto SKR04", "Gehört dazu", "Beispiele", "Gehört nicht dazu", "Übliche Umsatzsteuer", "Zeile der Anlage EÜR"],
    ...zeilen.map((z) => [z.gruppe, z.label, z.SKR03, z.SKR04, z.was, z.beispiele, z.nicht, z.ust, z.euer]),
  ]);
}
