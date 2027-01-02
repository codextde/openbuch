/*
 * Benachrichtigungen ohne Serverbezug: wozu es sie gibt, wie sie ankommen und was gilt, solange niemand gewählt hat.
 */

/** `app`: Glocke in OpenBuch, `mail`: E-Mail, `push`: Mitteilung auf Geräten, an denen die Person sie eingeschaltet hat */
export interface Wege {
  app: boolean;
  mail: boolean;
  push: boolean;
}
export const WEGE = ["app", "mail", "push"] as const satisfies readonly (keyof Wege)[];
export const WEG_LABEL: Record<keyof Wege, string> = { app: "In OpenBuch", mail: "E-Mail", push: "Gerät" };

interface ArtAngaben {
  label: string;
  hinweis: string;
  gruppe: "arbeit" | "geld" | "betrieb";
  /** Wer diese Seite nicht öffnen darf, erfährt auch nichts davon */
  seite: string;
  vorgabe: Wege;
}

const NUR_APP = { app: true, mail: false, push: true } as const;

export const BENACHRICHTIGUNGEN = {
  aufgabe: {
    label: "Neue Aufgabe für dich",
    hinweis: "Jemand gibt dir eine Aufgabe.",
    gruppe: "arbeit",
    seite: "/aufgaben",
    vorgabe: { app: true, mail: true, push: true },
  },
  erinnerung: {
    label: "Erinnerung an eine Aufgabe",
    hinweis: "Zum Zeitpunkt, der an der Aufgabe steht.",
    gruppe: "arbeit",
    seite: "/aufgaben",
    vorgabe: { app: true, mail: true, push: true },
  },
  kommentar: {
    label: "Kommentare",
    hinweis: "Jemand nennt dich mit @ oder antwortet, wo du schon geschrieben hast.",
    gruppe: "arbeit",
    seite: "/benachrichtigungen",
    vorgabe: { app: true, mail: true, push: true },
  },
  unterlagen: {
    label: "Neues unter „Meine Unterlagen“",
    hinweis: "Eine neue Abrechnung oder Bescheinigung liegt für dich bereit.",
    gruppe: "arbeit",
    seite: "/meine-unterlagen",
    vorgabe: { app: true, mail: true, push: true },
  },
  portal: {
    label: "Kundenportal",
    hinweis: "Ein Kunde nimmt ein Angebot an, lehnt es ab oder bezahlt online.",
    gruppe: "arbeit",
    seite: "/angebote",
    vorgabe: NUR_APP,
  },
  eingang: { label: "Zahlungseingang", hinweis: "Geld ist auf einem deiner Konten angekommen.", gruppe: "geld", seite: "/bank", vorgabe: NUR_APP },
  ausgang: { label: "Größere Abbuchung", hinweis: "Mehr als dein Betrag ist abgegangen.", gruppe: "geld", seite: "/bank", vorgabe: NUR_APP },
  karte: {
    label: "Kartenzahlung ohne Beleg",
    hinweis: "Mit dem Weg, den Beleg gleich zu fotografieren.",
    gruppe: "geld",
    seite: "/bank",
    vorgabe: { app: false, mail: false, push: true },
  },
  ruecklastschrift: { label: "Rücklastschrift", hinweis: "Die Bank hat eine Lastschrift zurückgegeben.", gruppe: "geld", seite: "/bank", vorgabe: NUR_APP },
  stand: { label: "Niedriger Kontostand", hinweis: "Ein Konto fällt unter deinen Betrag.", gruppe: "geld", seite: "/bank", vorgabe: NUR_APP },
  abruf: {
    label: "Kontoabruf gestört",
    hinweis: "Eine Bank liefert keine Umsätze mehr oder will eine neue Freigabe.",
    gruppe: "geld",
    seite: "/bank/verbindungen",
    vorgabe: NUR_APP,
  },
  beleg: {
    label: "Neuer Beleg zu prüfen",
    hinweis: "Per E-Mail, über ein Programm oder von anderen hochgeladen.",
    gruppe: "betrieb",
    seite: "/belege",
    vorgabe: NUR_APP,
  },
  ueberfaellig: {
    label: "Rechnung überfällig",
    hinweis: "Am Tag nach der Fälligkeit.",
    gruppe: "betrieb",
    seite: "/rechnungen",
    vorgabe: NUR_APP,
  },
  steuer: {
    label: "Steuertermin",
    hinweis: "An denselben Tagen vorher wie die Erinnerung per E-Mail.",
    gruppe: "betrieb",
    seite: "/fristen",
    vorgabe: NUR_APP,
  },
  postfach: {
    label: "Postfach für Belege gestört",
    hinweis: "Wenn der Abruf zweimal nacheinander scheitert.",
    gruppe: "betrieb",
    seite: "/belege",
    vorgabe: { app: true, mail: true, push: true },
  },
  kanzlei: {
    label: "Belegversand an die Kanzlei gestört",
    hinweis: "Wenn dein Postfach zweimal nacheinander nicht sendet.",
    gruppe: "betrieb",
    seite: "/einstellungen",
    vorgabe: { app: true, mail: true, push: true },
  },
  kasse: {
    label: "Ausfall der TSE an der Ladenkasse",
    hinweis: "Wenn er beginnt, und noch einmal, wenn er länger als einen Tag dauert.",
    gruppe: "betrieb",
    // Der Inhaber: Wer nur verkauft, sieht den Ausfall an der Kasse
    seite: "/ladenkasse/einrichten",
    vorgabe: { app: true, mail: true, push: true },
  },
  morgens: {
    label: "Jeden Morgen: was wartet",
    hinweis: "Belege, Überfälliges, offene Umsätze und Termine, wenn sich etwas geändert hat.",
    gruppe: "betrieb",
    seite: "/benachrichtigungen",
    vorgabe: { app: false, mail: false, push: false },
  },
  montags: {
    label: "Jeden Montag: was wartet",
    hinweis: "Dasselbe einmal in der Woche. Wartet nichts, kommt nichts.",
    gruppe: "betrieb",
    seite: "/benachrichtigungen",
    vorgabe: { app: false, mail: false, push: false },
  },
} as const satisfies Record<string, ArtAngaben>;

export type BenachrichtigungArt = keyof typeof BENACHRICHTIGUNGEN;
export const BENACHRICHTIGUNG_ARTEN = Object.keys(BENACHRICHTIGUNGEN) as BenachrichtigungArt[];

/** Gewählte Wege über der Vorgabe; eine Art, die erst ein Update brachte, nimmt die Vorgabe */
export const wegeVon = (gewaehlt: Partial<Record<BenachrichtigungArt, Wege>>, art: BenachrichtigungArt): Wege =>
  gewaehlt[art] ?? BENACHRICHTIGUNGEN[art].vorgabe;

/** Ob `stunde` in der Ruhezeit liegt, auch über Mitternacht; ohne Ruhezeit nie */
export function inRuhezeit(stunde: number, von: number | null, bis: number | null): boolean {
  if (von === null || bis === null || von === bis) return false;
  return von < bis ? stunde >= von && stunde < bis : stunde >= von || stunde < bis;
}
