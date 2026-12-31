import { type Cents, formatEuro, type LohnZahlung } from "@haben/core";
import { BankError } from "./bank-error.ts";

const OFFEN_ERST: Partial<Record<LohnZahlung, string>> = {
  lohnVorschuss: "Ein Vorschuss kommt nur zurück, wenn er vorher ausgezahlt wurde.",
  aagErstattung: "Sie steht dort, sobald du den Antrag unter Lohn › Erstattungen vermerkst oder eine Lohnbuchung sie enthält.",
  kugErstattung: "Es steht dort, sobald eine Abrechnung mit Kurzarbeitergeld festgeschrieben ist oder eine Lohnbuchung es enthält.",
};

/**
 * Vorschuss an Mitarbeiter, Erstattung der Krankenkasse und Kurzarbeitergeld sind Forderungen: Ein Vorschuss entsteht erst mit der Auszahlung,
 * zurück kommt höchstens der offene Betrag. true, wenn die Zahlung passt; false, wenn die Regeln der Verbindlichkeiten gelten.
 */
export function lohnforderungPasst(kind: LohnZahlung, amount: Cents, offen: Cents, konto: string): boolean {
  const hinweis = OFFEN_ERST[kind];
  if (!hinweis) return false;
  if (amount < 0) return kind === "lohnVorschuss";
  if (amount <= -offen) return true;
  throw new BankError(offen < 0 ? `Auf Konto ${konto} sind nur ${formatEuro(-offen)} offen.` : `Auf Konto ${konto} ist nichts offen. ${hinweis}`);
}
