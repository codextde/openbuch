import {
  amountError,
  type Cents,
  formatDecimal,
  kleinunternehmerAm,
  type KleinunternehmerStand,
  LOHNBUERO_ART_KEYS,
  LOHNBUERO_GRUPPEN,
  type LohnbueroArt,
  lohnbueroArt,
  lohnbueroArtErlaubt,
  type LohnbueroFirma,
  type LohnbueroGruppe,
  lohnbueroProbleme,
  lohnbueroSeite,
  type LohnbueroZeile,
  monatsgrenzen,
  parseEuro,
} from "@haben/core";
import type { KostenstellenWahlwert } from "../KostenstelleWahl.tsx";
import type { SelectGroup } from "../Select.tsx";

/** Zeilen der Lohnbuchung, wie sie im Formular stehen: Beträge als Text, Kostenstellen als id */
export interface FormZeile {
  key: number;
  seite: "soll" | "haben";
  art: LohnbueroArt | "";
  text: string;
  betrag: string;
  /** Bruttowert für die Umsatzsteuer; leer = wie der Betrag */
  ustBrutto: string;
  kost1: string;
  kost2: string;
}

export type FormFeld = "art" | "betrag" | "ustBrutto";

export const leereZeile = (key: number, seite: FormZeile["seite"], art: FormZeile["art"] = ""): FormZeile => ({
  key,
  seite,
  art,
  text: "",
  betrag: "",
  ustBrutto: "",
  kost1: "",
  kost2: "",
});

const ERSTE_ZEILEN: readonly LohnbueroArt[] = ["gehaelter", "sozial", "netto", "lohnsteuer", "sozialversicherung"];

/** Leeres Formular: die Zeilen, die fast jede Abrechnung hat */
export const startZeilen = (): FormZeile[] => ERSTE_ZEILEN.map((art, i) => leereZeile(i + 1, lohnbueroSeite(art), art));

/** Zeilen einer Buchung oder einer eingelesenen Datei im Formular; Kostenstellen, die es nicht gibt, bleiben leer und werden genannt */
export function ausZeilen(
  zeilen: readonly LohnbueroZeile[],
  kostenstellen: readonly KostenstellenWahlwert[],
  ab = 1,
): { zeilen: FormZeile[]; fehlend: string[] } {
  const fehlend = new Set<string>();
  const stelle = (dimension: "kost1" | "kost2", code: string | null | undefined) => {
    if (!code) return "";
    const treffer = kostenstellen.find((k) => k.dimension === dimension && k.code === code);
    if (!treffer) fehlend.add(code);
    return treffer?.id ?? "";
  };
  return {
    zeilen: zeilen.map((z, i) => ({
      key: ab + i,
      seite: lohnbueroSeite(z.art),
      art: z.art,
      text: z.text ?? "",
      betrag: formatDecimal(z.betrag),
      ustBrutto: z.ustBrutto == null ? "" : formatDecimal(z.ustBrutto),
      kost1: stelle("kost1", z.kost1),
      kost2: stelle("kost2", z.kost2),
    })),
    fehlend: [...fehlend],
  };
}

/** Firma am letzten Tag des Monats (JJJJ-MM), dem Buchungstag: Nach einem Wechsel zählt der Stand von damals, nicht der von heute */
export function firmaImMonat(
  firma: Omit<LohnbueroFirma, "kleinunternehmer"> & { kleinunternehmerStand: KleinunternehmerStand },
  monat: string,
): LohnbueroFirma {
  const [jahr, monatNr] = monat.split("-").map(Number) as [number, number];
  const { kontenrahmen, rechtsform, kleinunternehmerStand } = firma;
  return { kontenrahmen, rechtsform, kleinunternehmer: kleinunternehmerAm(kleinunternehmerStand, monatsgrenzen(jahr, monatNr).letzter) };
}

const leer = (text: string) => text.trim() === "";

/** Eine Zeile ohne Betrag wird nicht gebucht, etwa ein Einbehalt, den es in diesem Monat nicht gibt */
export const zaehlt = (z: FormZeile) => !leer(z.betrag) || !leer(z.ustBrutto);

export const centsAus = (text: string): Cents => parseEuro(text) ?? 0;

/** Zeilen für Server und Prüfung; ohne Art oder mit unlesbarem Betrag fehlt die Zeile, das melden die Felder */
export function zuBuchen(zeilen: readonly FormZeile[], kostenstellen: readonly KostenstellenWahlwert[]): LohnbueroZeile[] {
  const code = (id: string) => kostenstellen.find((k) => k.id === id)?.code ?? null;
  return zeilen.filter(zaehlt).flatMap((z) =>
    z.art === ""
      ? []
      : [
          {
            art: z.art,
            betrag: centsAus(z.betrag),
            text: z.text.trim() || null,
            ustBrutto: hatUst(z.art) && !leer(z.ustBrutto) ? centsAus(z.ustBrutto) : null,
            kost1: code(z.kost1),
            kost2: code(z.kost2),
          },
        ],
  );
}

/** Steuerbar, also mit einem Bruttowert für die Umsatzsteuer oder die Umsatzgrenze der Kleinunternehmer */
const hatUst = (art: LohnbueroArt) => lohnbueroArt(art).ust !== undefined;

/** Sachbezüge mit Umsatzsteuer gibt es für Kleinunternehmer nicht, ihre eigene Art nur für sie */
export const passtZurFirma = (art: LohnbueroArt, { rechtsform, kleinunternehmer }: LohnbueroFirma) =>
  lohnbueroArtErlaubt(art, rechtsform) && (!hatUst(art) || (lohnbueroArt(art).ust === 0) === kleinunternehmer);

export interface FormFehler {
  /** Fehler je Feld unter `<key>.<feld>` */
  felder: Record<string, string>;
  /** Was die ganze Buchung betrifft */
  buchung: string | null;
}

/** Was dem Buchen im Weg steht: am Feld, was an einer Zeile liegt, sonst für die ganze Buchung */
export function formFehler(zeilen: readonly FormZeile[], firma: LohnbueroFirma): FormFehler {
  const felder: Record<string, string> = {};
  const gezaehlt = zeilen.filter(zaehlt);
  for (const z of gezaehlt) {
    if (z.art === "") felder[`${z.key}.art`] = "Wähle, wofür der Betrag ist.";
    for (const feld of ["betrag", "ustBrutto"] as const) {
      if (!leer(z[feld]) && parseEuro(z[feld]) === null) felder[`${z.key}.${feld}`] = amountError("den Betrag", 10_000, { optional: true });
    }
  }
  const mitArt = gezaehlt.filter((z) => z.art !== "");
  const probleme = lohnbueroProbleme(zuBuchen(gezaehlt, []), firma);
  for (const { zeile, feld, text } of probleme) {
    if (zeile === undefined) continue;
    felder[`${mitArt[zeile]!.key}.${feld ?? "art"}`] ??= text;
  }
  const buchung = probleme.find((p) => p.zeile === undefined)?.text ?? null;
  return { felder, buchung: Object.keys(felder).length > 0 ? null : buchung };
}

/** Zeilenarten zur Auswahl, nach Gruppen; was es in der Rechtsform nicht gibt, fehlt, solange es nicht gewählt ist */
export function artGruppen(seite: FormZeile["seite"], firma: LohnbueroFirma, gewaehlt: string): SelectGroup[] {
  return (Object.keys(LOHNBUERO_GRUPPEN) as LohnbueroGruppe[]).flatMap((gruppe) => {
    const options = LOHNBUERO_ART_KEYS.filter(
      (art) => lohnbueroArt(art).gruppe === gruppe && lohnbueroSeite(art) === seite && (art === gewaehlt || passtZurFirma(art, firma)),
    ).map((art) => {
      const { label, hilfe } = lohnbueroArt(art);
      return { value: art, label, ...(hilfe ? { description: hilfe } : {}) };
    });
    return options.length > 0 ? [{ title: LOHNBUERO_GRUPPEN[gruppe].titel, options }] : [];
  });
}
