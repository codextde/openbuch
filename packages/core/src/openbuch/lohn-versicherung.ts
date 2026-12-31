import { nachRegelaltersgrenze } from "../lohnabrechnung/alter.ts";
import type { Beschaeftigungsgruppe } from "../lohnabrechnung/gruppen.ts";
import type { Beschaeftigungsart, Bestandteil } from "../lohnabrechnung/typen.ts";
import type { Cents } from "../money.ts";
import { GERINGVERDIENERGRENZE, type SvAnteile, type SvVersicherung } from "../sozialversicherung/index.ts";

/*
 * Wer nicht wie üblich in allen Zweigen versichert ist: Ausbildung, Studium, Schule, Geschäftsführung ohne Beteiligung, Rente und
 * Mitglieder eines Versorgungswerks. Schlüssel nach dem Gemeinsamen Rundschreiben „Gemeinsames Meldeverfahren“, Anlage 2
 * (Personengruppen, Stand 17.6.2026); Studium und Praktikum nach dem Gemeinsamen Rundschreiben vom 23.11.2016.
 */

/** Rente der Person; danach richten sich Beitragssatz und Beitragsgruppen */
export const RENTENARTEN = {
  keine: "Keine Rente",
  altersvollrente: "Volle Altersrente",
  teilrente: "Teilrente wegen Alters bis zwei Drittel",
  teilrente_hoch: "Teilrente wegen Alters über zwei Dritteln",
  versorgungswerk: "Altersrente aus einem Versorgungswerk",
  erwerbsminderung: "Rente wegen voller Erwerbsminderung",
  andere: "Andere Rente, etwa Witwen- oder Waisenrente",
  nie: "Keine Rente und nie rentenversichert",
} as const;
export type Rentenart = keyof typeof RENTENARTEN;

export interface LohnRente {
  /** Leer: noch nicht gefragt */
  art: "" | Rentenart;
  /** Erster Monat, ab dem die Person auf die Versicherungsfreiheit verzichtet (§ 5 Abs. 4 Satz 2 SGB VI), JJJJ-MM-01 */
  verzichtAb: string | null;
}

/** Berufsständische Versorgung statt gesetzlicher Rente (§ 6 Abs. 1 Satz 1 Nr. 1 SGB VI) */
export interface LohnVersorgungswerk {
  name: string;
  mitgliedsnummer: string;
  /** Der Betrieb überweist den ganzen Beitrag; sonst zahlt er seinen Zuschuss mit dem Lohn aus */
  firmenzahler: boolean;
  iban: string;
}

/** Was eine Abrechnung davon festhält; fehlt, wenn alles wie üblich ist */
export interface Versicherung extends SvVersicherung {
  gruppe?: Exclude<Beschaeftigungsgruppe, "kurzfristig">;
  personengruppe: string;
}

interface Angaben {
  art: Beschaeftigungsart;
  gruppe: "" | Beschaeftigungsgruppe;
  rente: LohnRente;
  versorgungswerk: LohnVersorgungswerk | null;
  geburtsdatum: string;
}

const AUSBILDUNG = { kv: "voll", rv: "voll", av: "voll", ausbildung: true } as const;
const GRUPPEN: Record<Exclude<Beschaeftigungsgruppe, "kurzfristig" | "geschaeftsfuehrung">, Omit<Versicherung, "gruppe">> = {
  azubi: { personengruppe: "102", ...AUSBILDUNG },
  // Während der Praxisphasen weder Arbeitnehmer noch Auszubildende im Sinne des AAG (Rundschreiben vom 23.11.2016, B 2.2)
  dual: { personengruppe: "102", ...AUSBILDUNG, umlagen: "ohneU1U2" },
  // Vor- und Nachpraktikum: Beschäftigung zur Berufsausbildung (Rundschreiben vom 23.11.2016, B 3.1)
  praktikum: { personengruppe: "105", ...AUSBILDUNG },
  // Vorgeschriebenes Praktikum im Studium: frei nach § 6 Abs. 1 Nr. 3 SGB V, § 5 Abs. 3 SGB VI, § 27 Abs. 4 Satz 1 Nr. 2 SGB III
  zwischenpraktikum: { personengruppe: "190", kv: "frei", rv: "frei", av: "frei", ausbildung: true },
  werkstudent: { personengruppe: "106", kv: "frei", rv: "voll", av: "frei" },
  // § 27 Abs. 4 Satz 1 Nr. 1 SGB III
  schueler: { personengruppe: "101", kv: "voll", rv: "voll", av: "frei" },
};

/** Was die Gruppe neben weiteren Beschäftigungen heißt (lohnabrechnung/mehrfach.ts) */
export function gruppeNebenAnderen(gruppe: "" | Beschaeftigungsgruppe): { ausbildung: boolean; kvFrei: boolean } {
  const g = gruppe === "" || gruppe === "kurzfristig" || gruppe === "geschaeftsfuehrung" ? null : GRUPPEN[gruppe];
  return { ausbildung: Boolean(g?.ausbildung), kvFrei: g?.kv === "frei" };
}

const imMonat = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/**
 * Frei in der Rentenversicherung nach § 5 Abs. 4 Satz 1 SGB VI: mit voller Altersrente oder ohne je versichert gewesen zu sein ab dem
 * Monat nach der Regelaltersgrenze, mit der Altersrente eines Versorgungswerks schon vorher; ein Verzicht hebt es auf (Satz 2)
 */
export function rentenversicherungsfrei({ rente, geburtsdatum }: Pick<Angaben, "rente" | "geburtsdatum">, jahr: number, monat: number): boolean {
  if (rente.verzichtAb !== null && imMonat(jahr, monat) >= rente.verzichtAb.slice(0, 7)) return false;
  if (rente.art === "versorgungswerk") return true;
  return (rente.art === "altersvollrente" || rente.art === "nie") && nachRegelaltersgrenze(geburtsdatum, jahr, monat);
}

/**
 * Ohne Anspruch auf Krankengeld (§ 50 Abs. 1 Satz 1 Nr. 1 SGB V): volle Altersrente und volle Erwerbsminderung, seit 2027 auch die
 * Teilrente über zwei Dritteln (BGBl. 2026 I Nr. 228). Die Rente eines Versorgungswerks steht dort nicht.
 */
const ohneKrankengeld = (art: LohnRente["art"], jahr: number) =>
  art === "altersvollrente" || art === "erwerbsminderung" || (art === "teilrente_hoch" && jahr >= 2027);

/** Versicherung einer Person im Monat; null, wenn alles wie üblich ist oder die Rente fehlt */
export function versicherungImMonat(p: Angaben, jahr: number, monat: number): Versicherung | null {
  const { gruppe, rente } = p;
  if (p.art === "ggf" || gruppe === "kurzfristig") return null;
  // Im Minijob zählt nur, ob die Person in der Rentenversicherung frei ist
  if (p.art === "minijob") return rentenversicherungsfrei(p, jahr, monat) ? { personengruppe: "109", kv: "voll", rv: "arbeitgeber", av: "frei" } : null;
  if (gruppe !== "" && gruppe !== "geschaeftsfuehrung") return { gruppe, ...GRUPPEN[gruppe] };
  const nach = nachRegelaltersgrenze(p.geburtsdatum, jahr, monat);
  if (nach && rente.art === "") return null;
  const frei = rentenversicherungsfrei(p, jahr, monat);
  const altersrente = rente.art === "altersvollrente" || rente.art === "versorgungswerk";
  const v: Versicherung = {
    ...(gruppe === "geschaeftsfuehrung" ? { gruppe } : {}),
    personengruppe: altersrente ? (frei ? "119" : "120") : "101",
    kv: ohneKrankengeld(rente.art, jahr) ? "ermaessigt" : "voll",
    rv: frei ? "arbeitgeber" : p.versorgungswerk ? "befreit" : "voll",
    // Nach der Regelaltersgrenze frei (§ 28 Abs. 1 Nr. 1 SGB III), der Betrieb zahlt weiter; mit voller Erwerbsminderung ganz (Abs. 2)
    av: nach ? "arbeitgeber" : rente.art === "erwerbsminderung" ? "frei" : "voll",
    // Geschäftsführer einer GmbH gehören nicht zu den Arbeitnehmern der Entgeltfortzahlung
    ...(gruppe === "geschaeftsfuehrung" ? { umlagen: "ohneU1" as const } : {}),
  };
  const ueblich = !v.gruppe && v.personengruppe === "101" && v.kv === "voll" && v.rv === "voll" && v.av === "voll";
  return ueblich ? null : v;
}

/** Angaben, die nicht zusammenpassen; für Formular und Server */
export function versicherungFehler(p: Omit<Angaben, "geburtsdatum">): { feld: "rente" | "versorgungswerk"; meldung: string } | null {
  const { gruppe, rente, versorgungswerk } = p;
  const besondere = gruppe !== "" && gruppe !== "geschaeftsfuehrung" && gruppe !== "kurzfristig";
  const pruefungen: [boolean, "rente" | "versorgungswerk", string][] = [
    [besondere && !["", "keine", "andere"].includes(rente.art), "rente", "Ausbildung oder Studium neben dieser Rente rechnet OpenBuch nicht"],
    [
      rente.verzichtAb !== null && !["altersvollrente", "versorgungswerk", "nie"].includes(rente.art),
      "rente",
      "Einen Verzicht auf die Versicherungsfreiheit gibt es nur, wenn die Person sonst frei wäre",
    ],
    [rente.verzichtAb !== null && !rente.verzichtAb.endsWith("-01"), "rente", "Der Verzicht rechnet ab dem Beginn eines Monats"],
    [versorgungswerk !== null && besondere, "versorgungswerk", "Ein Versorgungswerk neben Ausbildung oder Studium rechnet OpenBuch nicht"],
    [versorgungswerk !== null && p.art !== "beschaeftigt", "versorgungswerk", "Ein Versorgungswerk rechnet OpenBuch nur bei Sozialversicherungspflicht"],
    [
      versorgungswerk !== null && rente.verzichtAb !== null,
      "versorgungswerk",
      "Verzicht auf die Versicherungsfreiheit und Versorgungswerk gehen nicht zusammen",
    ],
    [versorgungswerk?.name === "", "versorgungswerk", "Der Name des Versorgungswerks fehlt"],
    [Boolean(versorgungswerk?.firmenzahler && !versorgungswerk.iban), "versorgungswerk", "Für die Überweisung fehlt die IBAN des Versorgungswerks"],
  ];
  const [, feld, meldung] = pruefungen.find(([gilt]) => gilt) ?? [];
  return feld && meldung ? { feld, meldung } : null;
}

/** Was in einem Monat nach der Regelaltersgrenze noch fehlt */
export function renteOffen(v: Versicherung | undefined, geburtsdatum: string | undefined, jahr: number, monat: number): string | null {
  if (!geburtsdatum || !nachRegelaltersgrenze(geburtsdatum, jahr, monat) || v?.av === "arbeitgeber") return null;
  return v?.gruppe
    ? "Ausbildung oder Studium nach der Regelaltersgrenze rechnet OpenBuch nicht. Lass die Person extern abrechnen."
    : "Nach der Regelaltersgrenze hängen die Beiträge von der Rente ab. Trag bei der Person unter „Rente“ ein, was sie bezieht.";
}

/** Voraussetzungen, die nur der Betrieb kennt; `rv` sind die Anteile aus dem laufenden Lohn */
export function versicherungHinweise({ versicherung: v, monatsgehalt }: { versicherung?: Versicherung; monatsgehalt: Cents }, rv: SvAnteile): string[] {
  if (v?.gruppe === "werkstudent")
    return [
      "Werkstudent bleibt, wer in der Vorlesungszeit höchstens 20 Stunden in der Woche arbeitet, bei allen Arbeitgebern zusammen. Mehr geht nur abends, am Wochenende und in den Semesterferien, und höchstens 26 Wochen im Jahr (Gemeinsames Rundschreiben vom 23.11.2016, A 1.2).",
    ];
  if (!v?.ausbildung || v.rv === "frei" || rv.ag === 0) return [];
  if (rv.an === 0) return ["Bis 325 € im Monat trägt der Betrieb die Beiträge allein (§ 20 Abs. 3 SGB IV)."];
  return monatsgehalt <= GERINGVERDIENERGRENZE
    ? [
        "Mit den übrigen Bezügen liegt der Monat über 325 €, die Beiträge tragen beide zur Hälfte (§ 20 Abs. 3 SGB IV). Ist das jeden Monat so, trag bei der Person die Personengruppe 102 ein.",
      ]
    : [];
}

/** Zeile nach dem Netto, mit der der Betrieb den ganzen Beitrag an das Versorgungswerk überweist */
export const VERSORGUNGSWERK_ABZUG = "versorgungswerk";
export const versorgungswerkAbzug = (w: { name: string; firmenzahler: boolean } | undefined, beitrag: Cents | undefined) =>
  w?.firmenzahler && beitrag ? { bezeichnung: `Beitrag an ${w.name}`, betrag: -beitrag, dritte: { id: VERSORGUNGSWERK_ABZUG, betrag: beitrag } } : null;

/** Eigener Anteil am Beitrag, den der Betrieb an das Versorgungswerk überweist */
export const versorgungswerkEigenanteil = (bestandteile: readonly Bestandteil[], zuschuss: Cents): Cents =>
  bestandteile.reduce((s, b) => (b.dritte?.id === VERSORGUNGSWERK_ABZUG ? s + b.dritte.betrag - zuschuss : s), 0);
