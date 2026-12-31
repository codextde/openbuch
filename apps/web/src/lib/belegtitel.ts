/*
 * Eigener Titel eines Belegs, etwa „Kostenvoranschlag“ statt „Angebot“. Belegart, Nummernkreis und E-Rechnung bleiben, wie sie sind.
 */

export const TITEL_VORSCHLAEGE = {
  rechnung: ["Honorarrechnung", "Honorarnote", "Liquidation", "Beitragsrechnung"],
  angebot: ["Kostenvoranschlag", "Kostenschätzung", "Proforma-Rechnung", "Leistungsverzeichnis"],
  auftragsbestaetigung: ["Bestellbestätigung", "Buchungsbestätigung", "Vertragsbestätigung"],
  lieferschein: ["Leistungsnachweis", "Arbeitsnachweis", "Tätigkeitsnachweis", "Übergabeprotokoll"],
} as const;

const PROFORMA = /pro[\s-]?forma/i;
const RECHNUNG = /rechnung|invoice/i;
/** So heißt nur, was der Kunde selbst ausstellt (§ 14 Abs. 4 Nr. 10 UStG) */
const GUTSCHRIFT = /gutschrift|credit\s?note|self[\s-]?bill/i;

/** Was gegen den Titel spricht, sonst null */
export function titelProblem(art: keyof typeof TITEL_VORSCHLAEGE, titel: string | null | undefined): string | null {
  if (!titel) return null;
  if (art === "lieferschein" || art === "auftragsbestaetigung") {
    // Mit einem solchen Titel hielte der Kunde sie für eine Abrechnung; eine Auftragsbestätigung weist auch noch Umsatzsteuer aus (§ 14c Abs. 2 UStG)
    const name = art === "lieferschein" ? "Ein Lieferschein" : "Eine Auftragsbestätigung";
    return RECHNUNG.test(titel) || GUTSCHRIFT.test(titel) ? `${name} darf nicht wie eine Rechnung oder Gutschrift heißen (§ 14c UStG).` : null;
  }
  if (art === "angebot") {
    // Wer Umsatzsteuer in einem Papier ausweist, das über eine Leistung abrechnet, schuldet sie (§ 14c Abs. 2 UStG). „Proforma“
    // sagt, dass nichts abgerechnet wird; darunter steht wie auf jedem Angebot, bis wann es gilt.
    return RECHNUNG.test(titel) && !PROFORMA.test(titel)
      ? "Ein Angebot darf nicht wie eine Rechnung heißen, sonst schuldest du die ausgewiesene Umsatzsteuer (§ 14c UStG). „Proforma-Rechnung“ geht."
      : null;
  }
  if (GUTSCHRIFT.test(titel)) return "Eine Rechnung darf nicht Gutschrift heißen; so heißt nur, was dein Kunde selbst ausstellt (§ 14 Abs. 4 Nr. 10 UStG).";
  if (PROFORMA.test(titel)) return "Eine Proforma-Rechnung ist keine Rechnung. Schreib sie als Angebot mit diesem Titel, dann wird nichts gebucht.";
  return null;
}

/** Ob man am Titel sieht, dass es eine Rechnung ist; sonst steht „Rechnung“ zusätzlich darunter */
export const nenntRechnung = (titel: string): boolean => RECHNUNG.test(titel);
