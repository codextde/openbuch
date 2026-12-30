import { type Cents, formatEuro, returnReason } from "@haben/core";
import type { BenachrichtigungArt } from "../../../openbuch/benachrichtigung/arten.ts";

/* Was ein neuer Umsatz für eine Benachrichtigung ist, nur nach seinen Angaben, ohne Datenbank */

export interface NeuerUmsatz {
  id: string;
  betrag: Cents;
  name: string;
  zweck: string;
  /** Buchungstext der Bank */
  typ: string;
  konto: string;
  kreditkarte: boolean;
  /** Die Gegenseite ist ein eigenes Konto */
  eigen: boolean;
  /** Die Gegenseite ist ein Mitarbeiter oder eine Krankenkasse, oder der Text nennt einen Mitarbeiter mit Namen */
  mitarbeiter: boolean;
  /** Noch nicht zugeordnet, und es liegt auch kein freier Beleg über denselben Betrag da */
  offen: boolean;
}

export interface Grenzen {
  eingangAb: Cents;
  ausgangAb: Cents;
}

const RUECKGABE = /r(ü|ue)ck(lastschrift|belastung)|lastschriftr(ü|ue)ckgabe/i;
const KARTE = /kartenzahlung|kartenumsatz|kartenverf(ü|ue)gung|girocard|debitkart|kreditkart|mastercard|maestro|\bvisa\b|\bcard payment\b/i;
/** Lohn und Gehalt auch dann, wenn die IBAN nicht bei den Mitarbeitern steht; lieber einmal zu viel verschwiegen */
const LOHN =
  /\b(lohn|l(ö|oe)hne|gehalt|geh(ä|ae)lter|entgelt|vergütung|lohnabrechnung|ausbildungsverg(ü|ue)tung|minijob|pf(ä|ae)ndung|verm(ö|oe)genswirksam|verm(ö|oe)gensbildung|sozialversicherung)\w*|\bSALA\b|\bBetriebsnummer \d+ Beitrag\b/i;

const text = ({ typ, zweck }: NeuerUmsatz) => `${typ} ${zweck}`;
export const istRuecklastschrift = (u: NeuerUmsatz) =>
  RUECKGABE.test(text(u)) || (/\b(RETURN|REJECT)\b/.test(text(u).toUpperCase()) && returnReason(text(u)) !== null);
/** Auch der Lohn, den die Bank zurückgibt. Eine „Vergütung“, die eingeht, ist dagegen meist eine bezahlte Rechnung */
export const istLohn = (u: NeuerUmsatz) => u.mitarbeiter || ((u.betrag < 0 || istRuecklastschrift(u)) && LOHN.test(text(u)));
const istKarte = (u: NeuerUmsatz) => u.betrag < 0 && (u.kreditkarte || KARTE.test(text(u)));

/**
 * Womit der Umsatz gemeldet werden kann, das Wichtigste zuerst; leer, wenn er niemanden etwas angeht. Eigene Umbuchungen sind
 * keine Neuigkeit, und Löhne nennt OpenBuch niemandem, auch nicht über Betrag oder Empfänger.
 */
export function umsatzArten(u: NeuerUmsatz, { eingangAb, ausgangAb }: Grenzen): BenachrichtigungArt[] {
  if (istLohn(u)) return [];
  if (istRuecklastschrift(u)) return ["ruecklastschrift"];
  if (u.eigen || u.betrag === 0) return [];
  if (u.betrag > 0) return u.betrag >= eingangAb ? ["eingang"] : [];
  return [...(u.offen && istKarte(u) ? (["karte"] as const) : []), ...(-u.betrag >= ausgangAb ? (["ausgang"] as const) : [])];
}

const wer = ({ name }: NeuerUmsatz, wort: string) => (name.trim() ? ` ${wort} ${name.trim()}` : "");

export function umsatzMeldung(art: BenachrichtigungArt, u: NeuerUmsatz): { titel: string; text: string } {
  const betrag = formatEuro(Math.abs(u.betrag));
  if (art === "karte") return { titel: `Beleg fehlt: ${betrag}${wer(u, "bei")}`, text: "Fotografier ihn am besten gleich." };
  const angaben = [u.konto, u.zweck.replace(/\s+/g, " ").trim().slice(0, 140)].filter(Boolean).join(" · ");
  if (art === "ruecklastschrift") {
    const grund = returnReason(text(u))?.text;
    return { titel: `Rücklastschrift: ${betrag}${wer(u, u.betrag < 0 ? "von" : "an")}`, text: [grund, angaben].filter(Boolean).join("\n") };
  }
  return { titel: art === "eingang" ? `${betrag} eingegangen${wer(u, "von")}` : `${betrag} abgebucht${wer(u, "für")}`, text: angaben };
}

const MEHRERE = {
  eingang: (n: number, summe: string) => `${n} Zahlungseingänge, zusammen ${summe}`,
  ausgang: (n: number, summe: string) => `${n} größere Abbuchungen, zusammen ${summe}`,
  karte: (n: number, summe: string) => `${n} Kartenzahlungen ohne Beleg, zusammen ${summe}`,
  ruecklastschrift: (n: number, summe: string) => `${n} Rücklastschriften, zusammen ${summe}`,
} as const;
export type UmsatzArt = keyof typeof MEHRERE;

/** Bringt ein Abruf vieles auf einmal, steht es in einer Zeile */
export function sammelMeldung(art: UmsatzArt, umsaetze: readonly NeuerUmsatz[]): { titel: string; text: string } {
  const summe = formatEuro(Math.abs(umsaetze.reduce((s, u) => s + u.betrag, 0)));
  const namen = [...new Set(umsaetze.map(({ name }) => name.trim()).filter(Boolean))];
  const rest = namen.length - 3;
  return { titel: MEHRERE[art](umsaetze.length, summe), text: namen.slice(0, 3).join(", ") + (rest > 0 ? ` und ${rest} weitere` : "") };
}
