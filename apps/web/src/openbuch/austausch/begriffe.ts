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

/** Größte Datei im Austausch */
export const DATEI_MAX = 100 * 1024 * 1024;
export const DATEIEN_JE_UPLOAD = 50;
export const ORDNER_MAX = 60;
export const NOTIZ_MAX = 500;

/** Was in den Austausch darf: Dokumente, Tabellen, Bilder, E-Mails, Exporte. Programme und Office-Dateien mit Makros nicht */
export const DATEIENDUNGEN = [
  "pdf",
  "doc docx odt rtf pages txt md",
  "xls xlsx ods csv tsv numbers",
  "ppt pptx odp key",
  "jpg jpeg png webp heic heif tif tiff gif bmp",
  "xml json zip 7z eml msg ics vcf",
  // Übergabedateien von DATEV, ELSTER und Banken
  "dat dtvf p7m p7s elster sta mta 940",
].flatMap((zeile) => zeile.split(" "));

const VORSCHAU = /\.(pdf|jpe?g|png|webp)$/i;
/** Ob der Browser die Datei selbst zeigt; alles andere lädt er herunter */
export const zeigtBrowser = (filename: string): boolean => VORSCHAU.test(filename);
