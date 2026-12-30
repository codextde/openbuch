import type { Auftragsparameter, FintsZahlungsart } from "./arten.ts";
import { binaerText, maskieren, type Rohsegment } from "./rohsegment.ts";

/** Dauerauftragsdetails (Data Dictionary): Turnus in Monaten oder Wochen, Tag im Monat (31 = Ultimo als 99) bzw. in der Woche */
export interface Dauerauftragsplan {
  ab: string;
  einheit: "M" | "W";
  turnus: number;
  /** 1 bis 30, 97 bis 99 für die letzten Tage des Monats; bei Wochen 1 = Montag */
  tag: number;
  bis: string | null;
}

export interface FintsZahlung {
  art: FintsZahlungsart;
  /** Auftraggeber; IBAN und BIC müssen denen in der pain.001 entsprechen */
  konto: { iban: string; bic: string | null };
  pain: string;
  /** Format der pain.001, wenn sie von der Bank kommt (Dauerauftrag löschen), sonst das der Bankparameter */
  descriptor?: string;
  /** Summe in Cent und Zahl der Überweisungen */
  summe: number;
  anzahl: number;
  /** Jede Überweisung eines Sammlers einzeln buchen, sofern die Bank das anbietet */
  einzelbuchung: boolean;
  /** Auf den Namensabgleich verzichten; nur bei Sammlern mit mehreren Überweisungen (FinTS VOP, C.10.7.2) */
  ohneAbgleich: boolean;
  plan?: Dauerauftragsplan;
  /** Nummer, unter der die Bank den Dauerauftrag führt; zum Löschen */
  auftragsnummer?: string;
}

const tag = (iso: string) => iso.replaceAll("-", "");
/** 1 Mio. Euro als „1000000,“, 1,50 € als „1,5“: Wertformat ohne führende und schließende Nullen (Formals, Kap. B.4) */
const wert = (cents: number) =>
  `${Math.floor(cents / 100)},${String(cents % 100)
    .padStart(2, "0")
    .replace(/0+$/, "")}`;

export const planText = (p: Dauerauftragsplan): string => [tag(p.ab), p.einheit, p.turnus, p.tag, ...(p.bis ? [tag(p.bis)] : [])].join(":");

const SAMMLER = new Set<FintsZahlungsart>(["sammler", "sammler_termin", "sammler_echtzeit"]);

/** Segment zum Auftrag; die Felder nennt Messages Kap. C.10.2 und C.10.3 */
export function auftragssegment(p: Auftragsparameter, z: FintsZahlung): Rohsegment {
  const konto = [z.konto.iban, ...(z.konto.bic ? [z.konto.bic] : [])].map(maskieren).join(":");
  const nachricht = [maskieren(z.descriptor ?? p.descriptor), binaerText(z.pain)];
  const felder: string[] = [konto];
  if (SAMMLER.has(z.art)) {
    // Parameter: [Vorlauf min, max,] höchste Anzahl, Summenfeld benötigt, Einzelbuchung erlaubt
    const ab = z.art === "sammler_termin" ? 3 : 1;
    felder.push(p.felder[ab] === "J" ? `${wert(z.summe)}:EUR` : "");
    if (z.art !== "sammler_echtzeit") felder.push(p.felder[ab + 1] === "J" ? (z.einzelbuchung ? "J" : "N") : "");
  }
  if (z.art === "dauerauftrag_loeschen") {
    // Löscht sofort; die Auftragsdaten schickt OpenBuch immer mit, auch wenn die Bank sie nicht verlangt
    felder.push(...nachricht, "", maskieren(z.auftragsnummer ?? ""), z.plan ? planText(z.plan) : "");
  } else {
    felder.push(...nachricht);
    if (z.art === "dauerauftrag" && z.plan) felder.push(planText(z.plan));
    // Nie stillschweigend als gewöhnliche Überweisung: „Umwandlung zulässig“ gibt es erst ab Version 2
    if (p.version === 2 && p.felder[z.art === "echtzeit" ? 0 : 2] === "J") felder.push("N");
  }
  return { id: p.segment, version: p.version, text: felder.join("+") };
}
