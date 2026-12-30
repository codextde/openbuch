import type { Cents } from "../money.ts";
import { compactIban } from "../sepa-text.ts";

export interface PartnerUmsatz {
  counterpartyName: string;
  counterpartyIban: string | null;
  /** Buchungsart, wie die Bank sie nennt */
  type: string | null;
  purpose: string;
  amount: Cents;
  bookingDate: string;
}

export interface Zahlungspartner {
  /** Bleibt über alle Abrufe gleich: Richtung und IBAN, ohne IBAN der Name */
  schluessel: string;
  /** `einzug` bucht von deinem Konto ab, `zahler` überweist dir */
  art: "einzug" | "zahler";
  name: string;
  iban: string | null;
  anzahl: number;
  letzte: string;
  summe: Cents;
}

const LASTSCHRIFT = /lastschrift|direct debit|\bsdd\b|einzug|einzugs?erm/i;
/** Von dir oder der Bank ausgelöst: Hier kennt niemand außer dir deine IBAN */
const EIGENER_AUFTRAG =
  /überweis|ueberweis|credit transfer|dauerauftrag|standing order|umbuchung|kartenzahlung|girocard|kreditkarte|bargeld|geldautomat|auszahlung|entgelt|geb(ü|ue)hr|zinsen|abschluss|rücklastschrift|ruecklastschrift|r-transaktion/i;

const normalName = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Wem eine neue IBAN zu sagen ist: wer in den Umsätzen eines Kontos abbucht oder dahin zahlt, je Partner eine Zeile, Abbucher
 * zuerst, dann nach Häufigkeit. Nennt die Bank die Buchungsart nicht, zählt ein Abgang erst ab dem zweiten Mal als Einzug:
 * Eine einzelne Überweisung hast du selbst ausgelöst.
 */
export function zahlungspartner(umsaetze: readonly PartnerUmsatz[], eigeneIbans: ReadonlySet<string>): Zahlungspartner[] {
  const gruppen = new Map<string, Zahlungspartner & { sicher: boolean }>();
  for (const u of umsaetze) {
    const iban = u.counterpartyIban ? compactIban(u.counterpartyIban) : null;
    const name = u.counterpartyName.trim();
    if ((!name && !iban) || (iban && eigeneIbans.has(iban))) continue;
    const text = u.type ?? "";
    const sicher = LASTSCHRIFT.test(text) && !/rück|rueck|return/i.test(text);
    if (!sicher && EIGENER_AUFTRAG.test(text) && !(u.amount > 0 && /überweis|ueberweis|credit transfer|dauerauftrag|standing order/i.test(text))) continue;
    const art = u.amount < 0 ? "einzug" : "zahler";
    const schluessel = `${art}:${iban ?? normalName(name)}`;
    const bisher = gruppen.get(schluessel);
    const juenger = !bisher || u.bookingDate >= bisher.letzte;
    gruppen.set(schluessel, {
      schluessel,
      art,
      iban,
      name: (juenger && name) || bisher?.name || name || iban!,
      anzahl: (bisher?.anzahl ?? 0) + 1,
      letzte: juenger ? u.bookingDate : bisher.letzte,
      summe: (bisher?.summe ?? 0) + u.amount,
      sicher: sicher || (bisher?.sicher ?? false),
    });
  }
  return [...gruppen.values()]
    .filter((g) => g.art === "zahler" || g.sicher || g.anzahl > 1)
    .sort(
      (a, b) =>
        Number(b.art === "einzug") - Number(a.art === "einzug") || b.anzahl - a.anzahl || b.letzte.localeCompare(a.letzte) || a.name.localeCompare(b.name),
    )
    .map(({ sicher: _sicher, ...partner }) => partner);
}

/** Text für E-Mail oder Brief an einen Zahlungspartner */
export function ibanMitteilung({
  art,
  firma,
  alt,
  neu,
  ab,
  kontoinhaber,
}: {
  art: Zahlungspartner["art"];
  firma: string;
  /** IBANs in Vierergruppen, Tag ausgeschrieben */
  alt: string;
  neu: string;
  ab: string;
  kontoinhaber: string;
}): { betreff: string; text: string } {
  const bitte =
    art === "einzug"
      ? "Bitte ziehen Sie fällige Beträge ab diesem Tag von der neuen Bankverbindung ein. Ein bestehendes SEPA-Lastschriftmandat gilt im Übrigen unverändert weiter. Ist dafür ein Formular oder ein neues Mandat nötig, genügt eine kurze Antwort."
      : "Bitte überweisen Sie Zahlungen ab diesem Tag nur noch auf die neue Bankverbindung und ändern Sie auch Daueraufträge.";
  return {
    betreff: `Neue Bankverbindung von ${firma}`,
    text: `Guten Tag,\n\nab dem ${ab} gilt für ${firma} eine neue Bankverbindung:\n\nKontoinhaber: ${kontoinhaber}\nNeue IBAN: ${neu}\nBisherige IBAN: ${alt}\n\n${bitte}\n\nMit freundlichen Grüßen\n${firma}`,
  };
}
