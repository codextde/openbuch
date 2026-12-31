/*
 * Eigener Titel eines Belegs, etwa „Kostenvoranschlag“ statt „Angebot“. Belegart, Nummernkreis und E-Rechnung bleiben, wie sie sind.
 */

export const TITEL_VORSCHLAEGE = {
  rechnung: ["Honorarrechnung", "Honorarnote", "Liquidation", "Beitragsrechnung"],
  angebot: ["Kostenvoranschlag", "Kostenschätzung", "Proforma-Rechnung", "Leistungsverzeichnis"],
  auftragsbestaetigung: ["Bestellbestätigung", "Buchungsbestätigung", "Vertragsbestätigung"],
  lieferschein: ["Leistungsnachweis", "Arbeitsnachweis", "Tätigkeitsnachweis", "Übergabeprotokoll"],
} as const;

/** Zum Vergleichen: klein, ohne Akzente, Umlaute auch ausgeschrieben, je Wort ein Leerzeichen dazwischen */
const vereinfacht = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/([aou])e/g, "$1")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const ohneLeerzeichen = (text: string) => vereinfacht(text).replaceAll(" ", "");
/** Ob eines der Wörter im Titel steckt, auch in einem längeren Wort oder mit Bindestrich geschrieben */
const nennt = (titel: string, woerter: readonly string[]) => woerter.some((wort) => ohneLeerzeichen(titel).includes(ohneLeerzeichen(wort)));

const PROFORMA = ["Proforma"];
const RECHNUNG = ["Rechnung", "Invoice"];
/** So heißt nur, was der Kunde selbst ausstellt (§ 14 Abs. 4 Nr. 10 UStG) */
const GUTSCHRIFT = ["Gutschrift", "Credit note", "Self-bill"];
/** Andere Namen für ein Papier, mit dem jemand abrechnet oder das eine Zahlung belegt */
const ABRECHNUNG = [
  ...TITEL_VORSCHLAEGE.rechnung,
  ...["Honorarforderung", "Kostennote", "Gebührennote", "Quittung", "Belastungsanzeige", "Debit note"],
  ...["Zahlungsaufforderung", "Zahlungsanforderung", "Payment request", "Request for payment"],
];
/** Faktura, Facture und Fattura, aber keine Manufaktur; Bill nur als ganzes Wort: „Waybill“ und „Bill of Lading“ begleiten Ware */
const FAKTURA = /(?<!manu)(fa[ck]tur|fattur)|\bbills?\b(?! of (lading|delivery))|^receipt$/;

const heisstWieRechnung = (titel: string) => nennt(titel, [...RECHNUNG, ...ABRECHNUNG]) || FAKTURA.test(vereinfacht(titel));

/** Was gegen den Titel spricht, sonst null */
export function titelProblem(art: keyof typeof TITEL_VORSCHLAEGE, titel: string | null | undefined): string | null {
  if (!titel) return null;
  if (art === "lieferschein" || art === "auftragsbestaetigung") {
    // Mit einem solchen Titel hielte der Kunde sie für eine Abrechnung; eine Auftragsbestätigung weist auch noch Umsatzsteuer aus (§ 14c Abs. 2 UStG)
    const name = art === "lieferschein" ? "Ein Lieferschein" : "Eine Auftragsbestätigung";
    return heisstWieRechnung(titel) || nennt(titel, GUTSCHRIFT) ? `${name} darf nicht wie eine Rechnung oder Gutschrift heißen (§ 14c UStG).` : null;
  }
  if (art === "angebot") {
    // Wer Umsatzsteuer in einem Papier ausweist, das über eine Leistung abrechnet, schuldet sie (§ 14c Abs. 2 UStG). „Proforma“
    // sagt, dass nichts abgerechnet wird; darunter steht wie auf jedem Angebot, bis wann es gilt.
    return heisstWieRechnung(titel) && !nennt(titel, PROFORMA)
      ? "Ein Angebot darf nicht wie eine Rechnung heißen, sonst schuldest du die ausgewiesene Umsatzsteuer (§ 14c UStG). „Proforma-Rechnung“ geht."
      : null;
  }
  if (nennt(titel, GUTSCHRIFT)) return "Eine Rechnung darf nicht Gutschrift heißen; so heißt nur, was dein Kunde selbst ausstellt (§ 14 Abs. 4 Nr. 10 UStG).";
  if (nennt(titel, PROFORMA)) return "Eine Proforma-Rechnung ist keine Rechnung. Schreib sie als Angebot mit diesem Titel, dann wird nichts gebucht.";
  return null;
}

/** Ob man am Titel sieht, dass es eine Rechnung ist; sonst steht „Rechnung“ zusätzlich darunter */
export const nenntRechnung = (titel: string): boolean => nennt(titel, RECHNUNG);
