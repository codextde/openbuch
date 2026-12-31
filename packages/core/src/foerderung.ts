import type { Kontenrahmen } from "./kontenplan.ts";

/*
 * Öffentliche Förderung als Einnahme unter „Direkt buchen“ (direkt-kategorie.ts): ohne Leistungsaustausch, also ohne
 * Umsatzsteuer (UStAE 10.2 Abs. 7). Konten „Investitionszuschüsse (steuerpflichtig)“ und „Investitionszulagen (steuerfrei)“
 * des DATEV-Kontenrahmens 2026 (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175).
 *
 * Der Zuschuss ist Betriebseinnahme, wenn er nicht die Anschaffungskosten mindert (Wahlrecht, R 6.5 Abs. 2 EStR). Die Zulage
 * gehört nicht zu den Einkünften (etwa § 13 InvZulG 2010). Die Anlage EÜR nimmt steuerfreie Betriebseinnahmen in Abschnitt 1 auf
 * und zieht sie bei der Ermittlung des Gewinns wieder ab, 2025 in Zeile 79 (Kz 241):
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-08-29-anlage-EUER-2025.pdf
 * Den Abzug bei der Körperschaftsteuer und in der E-Bilanz kennt OpenBuch noch nicht (zulagen.ts).
 */

export const FOERDERUNGEN = {
  investitionszuschuss: {
    label: "Investitionszuschuss (steuerpflichtig)",
    hint: "Öffentlicher Zuschuss zu einer Anschaffung, den du als Betriebseinnahme versteuerst. Soll er stattdessen die Anschaffungskosten mindern, kläre die Buchung vorher mit deiner Steuerberatung. Rückzahlbare Mittel sind ein Darlehen.",
  },
  investitionszulage: {
    label: "Investitionszulage (steuerfrei)",
    hint: "Zulage, die laut Gesetz oder Bescheid nicht zu den Einkünften gehört. In der Anlage EÜR zieht OpenBuch sie wieder vom Gewinn ab. Mit Bilanz gibst du die Körperschaftsteuererklärung oder die E-Bilanz dafür mit deiner Steuerberatung ab.",
  },
} as const;

export type Foerderung = keyof typeof FOERDERUNGEN;

export const FOERDERUNG_KONTEN: Record<Kontenrahmen, Record<Foerderung, string>> = {
  SKR03: { investitionszuschuss: "2743", investitionszulage: "2744" },
  SKR04: { investitionszuschuss: "4975", investitionszulage: "4980" },
};

export function istFoerderung(kategorie: string | null | undefined): kategorie is Foerderung {
  return kategorie != null && Object.hasOwn(FOERDERUNGEN, kategorie);
}

export const foerderungKonto = (kontenrahmen: Kontenrahmen, foerderung: Foerderung): string => FOERDERUNG_KONTEN[kontenrahmen][foerderung];
