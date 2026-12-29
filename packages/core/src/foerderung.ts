import type { Kontenrahmen } from "./kontenplan.ts";

/*
 * Öffentliche Förderung als Einnahme unter „Direkt buchen“ (direkt-kategorie.ts): ohne Leistungsaustausch, also ohne
 * Umsatzsteuer (UStAE 10.2 Abs. 7). Konten „Investitionszuschüsse (steuerpflichtig)“ und „Investitionszulagen (steuerfrei)“
 * des DATEV-Kontenrahmens 2026 (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175).
 *
 * Der Zuschuss ist Betriebseinnahme, wenn er nicht die Anschaffungskosten mindert (Wahlrecht, R 6.5 Abs. 2 EStR). Die Zulage
 * gehört nicht zu den Einkünften. In der EÜR zieht man sie bei der Ermittlung des Gewinns wieder ab; diese Zeile und den
 * Abzug bei der Körperschaftsteuer kennt OpenBuch noch nicht.
 */

export const FOERDERUNGEN = {
  investitionszuschuss: {
    label: "Investitionszuschuss (steuerpflichtig)",
    hint: "Öffentlicher Zuschuss zu einer Anschaffung, den du als Betriebseinnahme versteuerst. Soll er stattdessen die Anschaffungskosten mindern, kläre die Buchung vorher mit deiner Steuerberatung. Rückzahlbare Mittel sind ein Darlehen.",
  },
  investitionszulage: {
    label: "Investitionszulage (steuerfrei)",
    hint: "Zulage, die laut Gesetz oder Bescheid nicht zu den Einkünften gehört. Nur mit Bilanz; die Steuererklärung gibst du dann mit deiner Steuerberatung ab.",
  },
} as const;

export type Foerderung = keyof typeof FOERDERUNGEN;

const FOERDERUNG_KONTEN: Record<Kontenrahmen, Record<Foerderung, string>> = {
  SKR03: { investitionszuschuss: "2743", investitionszulage: "2744" },
  SKR04: { investitionszuschuss: "4975", investitionszulage: "4980" },
};

export function istFoerderung(kategorie: string | null | undefined): kategorie is Foerderung {
  return kategorie != null && Object.hasOwn(FOERDERUNGEN, kategorie);
}

export const foerderungKonto = (kontenrahmen: Kontenrahmen, foerderung: Foerderung): string => FOERDERUNG_KONTEN[kontenrahmen][foerderung];

/** Was eine Förderung in dieser Gewinnermittlung verhindert; null = buchbar */
export function foerderungFehler(kategorie: string, gewinnermittlung: "euer" | "bilanz"): string | null {
  if (kategorie !== "investitionszulage" || gewinnermittlung === "bilanz") return null;
  return "Eine steuerfreie Zulage kann OpenBuch in der EÜR noch nicht vom Gewinn abziehen (Zeile 79 der Anlage EÜR 2025). Kläre mit deiner Steuerberatung, wie du sie erfasst; ein steuerpflichtiger Zuschuss geht als „Investitionszuschuss“.";
}
