/* Begriffe des Austauschs mit der Steuerberatung, für Server und Oberfläche */

/** Die beiden Seiten: „firma“ sind Inhaber und Mitarbeiter mit dem Recht, „kanzlei“ jeder Zugang der Steuerberatung */
export type Seite = "firma" | "kanzlei";

export const SEITEN_NAME: Record<Seite, string> = { firma: "Firma", kanzlei: "Steuerberatung" };

export const andereSeite = (seite: Seite): Seite => (seite === "firma" ? "kanzlei" : "firma");

export const seiteVon = (konto: string): Seite => (konto === "steuerberatung" ? "kanzlei" : "firma");

export const FRAGE_MAX = 2000;

export type Zusammenarbeit = "offen" | "openbuch" | "datev" | "belege" | "keine";

export const ZUSAMMENARBEIT: readonly { value: Zusammenarbeit; label: string; hinweis: string }[] = [
  { value: "openbuch", label: "Arbeitet in OpenBuch", hinweis: "Sie hat einen eigenen Zugang und bucht oder prüft direkt hier." },
  { value: "datev", label: "Bekommt DATEV-Dateien", hinweis: "Du buchst selbst und gibst Buchungsstapel und Belege weiter." },
  { value: "belege", label: "Bekommt nur Belege", hinweis: "Du sammelst Belege und Rechnungen, gebucht wird in der Kanzlei." },
  { value: "keine", label: "Keine Steuerberatung", hinweis: "Du machst alles selbst." },
];

export const EMPFEHLUNGEN = {
  datev: "DATEV-Buchungsstapel",
  jahresarchiv: "Jahresarchiv (ZIP)",
  saldenliste: "Saldenliste (CSV)",
} as const;
export type Empfehlung = keyof typeof EMPFEHLUNGEN;

export const EMPFEHLUNG_ZEITRAEUME = { monat: "monatlich", quartal: "je Quartal", jahr: "jährlich" } as const;
export type EmpfehlungZeitraum = keyof typeof EMPFEHLUNG_ZEITRAEUME;

/** Umsatzsteuer im Buchungsstapel, wie im Download */
export const EMPFEHLUNG_STEUER = { getrennt: "Steuer in getrennten Zeilen", schluessel: "mit Steuerschlüssel" } as const;
export type EmpfehlungSteuer = keyof typeof EMPFEHLUNG_STEUER;
