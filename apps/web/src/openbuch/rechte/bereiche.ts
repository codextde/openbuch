/*
 * Rechte je Person, ohne Serverbezug: Bereiche, Stufen, Vorlagen und welche Seite zu welchem Bereich gehört. Der Server
 * prüft jede Anfrage damit (server/rechte/konto.ts), Navigation und Umleitung folgen nur.
 */

export type Stufe = "lesen" | "bearbeiten";

interface BereichAngaben {
  label: string;
  /** Was „Bearbeiten“ hier heißt; steht unter dem Namen des Bereichs */
  hinweis: string;
  /** Ohne „lesen“ gibt es nur an oder aus, etwa beim Festschreiben */
  stufen: readonly Stufe[];
  /** Ob die Steuerberatung das Recht zusätzlich zu ihrem Lesezugang bekommen kann */
  steuerberatung?: true;
}

const BEIDE = ["lesen", "bearbeiten"] as const;
const NUR_AN = ["bearbeiten"] as const;

export const BEREICHE = {
  verkauf: { label: "Angebote und Rechnungen", hinweis: "Angebote, Rechnungsentwürfe, Lieferscheine und Zeiteinträge", stufen: BEIDE },
  festschreiben: { label: "Rechnungen abschließen", hinweis: "Rechnungen festschreiben, versenden, stornieren und mahnen", stufen: NUR_AN },
  kontakte: { label: "Kontakte und Artikel", hinweis: "Kunden, Lieferanten, Artikel und Textbausteine", stufen: BEIDE, steuerberatung: true },
  belege: { label: "Belege erfassen", hinweis: "Belege hochladen, ausfüllen und als Entwurf ablegen", stufen: BEIDE, steuerberatung: true },
  buchen: { label: "Belege buchen", hinweis: "Belege buchen, stornieren und verrechnen", stufen: NUR_AN, steuerberatung: true },
  bank: { label: "Bank", hinweis: "Umsätze abrufen und zuordnen, ohne Konten und Zugangsdaten", stufen: BEIDE, steuerberatung: true },
  kasse: { label: "Kasse", hinweis: "Einnahmen und Ausgaben der Kasse, Kassensturz", stufen: BEIDE, steuerberatung: true },
  ladenkasse: {
    label: "Ladenkasse",
    hinweis: "An der Ladenkasse verkaufen, stornieren, Geld bewegen und abschließen; frühere Tage zeigt das Recht „Kasse“, einrichten kann nur der Inhaber",
    stufen: BEIDE,
    steuerberatung: true,
  },
  zahlungen: {
    label: "Überweisungen und Lastschriften",
    hinweis: "Zahlungen vorbereiten, Dateien für die Bank erstellen, an die Bank senden und freigeben",
    stufen: BEIDE,
  },
  anlagen: { label: "Anlagen und Fahrtenbuch", hinweis: "Anlagen, Abschreibungen, Fahrten und Darlehen", stufen: BEIDE, steuerberatung: true },
  buchhaltung: {
    label: "Buchhaltung und Auswertungen",
    hinweis: "Freie Buchungen, Auswertungen, Planung und Jahresabschluss",
    stufen: BEIDE,
    steuerberatung: true,
  },
  steuern: {
    label: "Steuern vorbereiten",
    hinweis: "Umsatzsteuer, Jahreserklärungen, Finanzamt und Fristen, Mitteilung und Prüfungsdaten der Ladenkasse",
    stufen: BEIDE,
    steuerberatung: true,
  },
  elster: { label: "An das Finanzamt senden", hinweis: "Meldungen mit dem Zertifikat der Firma über ELSTER senden", stufen: NUR_AN, steuerberatung: true },
  lohn: { label: "Lohn", hinweis: "Mitarbeiter, Abrechnungen und Meldungen", stufen: BEIDE, steuerberatung: true },
  exporte: { label: "Exporte", hinweis: "DATEV-Export und Jahresarchiv herunterladen", stufen: ["lesen"] },
  austausch: { label: "Austausch mit der Steuerberatung", hinweis: "Rückfragen stellen und beantworten, Dateien austauschen", stufen: BEIDE },
  einstellungen: { label: "Einstellungen", hinweis: "Firma, Gestaltung, Texte und Nummern, ohne Bankzugang und Zertifikat", stufen: BEIDE },
  zugaenge: { label: "Zugänge verwalten", hinweis: "Mitarbeiter und Steuerberatung einladen, Rechte ändern, sperren", stufen: NUR_AN },
} as const satisfies Record<string, BereichAngaben>;

export type Bereich = keyof typeof BEREICHE;
export type Rechte = Partial<Record<Bereich, Stufe>>;

export const BEREICH_LISTE = Object.keys(BEREICHE) as Bereich[];
export const isBereich = (value: unknown): value is Bereich => typeof value === "string" && Object.hasOwn(BEREICHE, value);

/** Bereiche, die eine Rolle bekommen kann: die Steuerberatung nur einen Teil, Mitarbeiter alle, andere Rollen keine */
export function moeglicheBereiche(role: string): Bereich[] {
  if (role === "mitarbeiter") return BEREICH_LISTE;
  if (role !== "steuerberatung") return [];
  return BEREICH_LISTE.filter((bereich) => (BEREICHE[bereich] as BereichAngaben).steuerberatung);
}

/** Ob ein gespeichertes Recht für „lesen“ oder „bearbeiten“ reicht; wer bearbeitet, liest auch */
export const reicht = (rechte: Rechte, bereich: Bereich, stufe: Stufe): boolean =>
  rechte[bereich] === "bearbeiten" || (stufe === "lesen" && rechte[bereich] === "lesen");

/** Rechte samt dem, was zur Rolle gehört: Fragen und Dateien tauscht die Steuerberatung immer aus */
export const wirksameRechte = (role: string, rechte: Rechte): Rechte => (role === "steuerberatung" ? { ...rechte, austausch: "bearbeiten" } : rechte);

/** Lässt nur gültige Paare durch, in der Reihenfolge der Bereiche; für Eingaben, Einladungen und Zeilen aus der Datenbank */
export function rechteLesen(role: string, werte: Readonly<Record<string, unknown>>): Rechte {
  const paare = moeglicheBereiche(role).flatMap((bereich) => {
    const stufe = werte[bereich];
    return (BEREICHE[bereich].stufen as readonly unknown[]).includes(stufe) ? [[bereich, stufe as Stufe] as const] : [];
  });
  return Object.fromEntries(paare);
}

export const gleicheRechte = (a: Rechte, b: Rechte) => BEREICH_LISTE.every((bereich) => a[bereich] === b[bereich]);

export interface Vorlage {
  key: string;
  label: string;
  hinweis: string;
  rechte: Rechte;
}

/** Vorlagen für Mitarbeiter; danach ist jedes Recht einzeln änderbar */
export const VORLAGEN: readonly Vorlage[] = [
  {
    key: "belege",
    label: "Belege einreichen",
    hinweis: "Lädt Belege hoch und füllt sie aus. Bucht nichts, sieht keine Zahlen.",
    rechte: { belege: "bearbeiten" },
  },
  {
    key: "laden",
    label: "Verkauf im Laden",
    hinweis: "Verkauft an der Ladenkasse und schließt sie ab. Sieht nur den laufenden Kassentag.",
    rechte: { ladenkasse: "bearbeiten" },
  },
  {
    key: "buero",
    label: "Büro",
    hinweis: "Schreibt Angebote und Rechnungen, pflegt Kontakte und erfasst Belege.",
    rechte: { verkauf: "bearbeiten", festschreiben: "bearbeiten", kontakte: "bearbeiten", belege: "bearbeiten" },
  },
  {
    key: "buchhaltung",
    label: "Buchhaltung",
    hinweis: "Führt Belege, Bank, Kasse und Rechnungen. Ohne Lohn, Zahlungen, Senden ans Finanzamt und Einstellungen.",
    rechte: {
      verkauf: "bearbeiten",
      festschreiben: "bearbeiten",
      kontakte: "bearbeiten",
      belege: "bearbeiten",
      buchen: "bearbeiten",
      bank: "bearbeiten",
      kasse: "bearbeiten",
      ladenkasse: "bearbeiten",
      anlagen: "bearbeiten",
      buchhaltung: "bearbeiten",
      steuern: "bearbeiten",
      exporte: "lesen",
      austausch: "bearbeiten",
    },
  },
  {
    key: "lesen",
    label: "Nur lesen",
    hinweis: "Sieht alles außer Lohn, Einstellungen und Zugängen und ändert nichts.",
    rechte: {
      verkauf: "lesen",
      kontakte: "lesen",
      belege: "lesen",
      bank: "lesen",
      kasse: "lesen",
      ladenkasse: "lesen",
      zahlungen: "lesen",
      anlagen: "lesen",
      buchhaltung: "lesen",
      steuern: "lesen",
      exporte: "lesen",
      austausch: "lesen",
    },
  },
  { key: "lohn", label: "Lohn", hinweis: "Führt Mitarbeiter und Abrechnungen und sonst nichts.", rechte: { lohn: "bearbeiten" } },
];

/** Vorlagen für die Steuerberatung; ihr Lesezugang gilt immer, die Rechte kommen dazu */
export const VORLAGEN_STEUERBERATUNG: readonly Vorlage[] = [
  { key: "lesen", label: "Liest nur", hinweis: "Auswertungen, Journal, Konten, Belege, festgeschriebene Rechnungen und Exporte.", rechte: {} },
  {
    key: "arbeitet",
    label: "Arbeitet mit",
    hinweis: "Bucht Belege, ordnet Bankumsätze zu und bereitet Steuern vor. Lohn und Senden ans Finanzamt schaltest du einzeln dazu.",
    rechte: {
      kontakte: "bearbeiten",
      belege: "bearbeiten",
      buchen: "bearbeiten",
      bank: "bearbeiten",
      kasse: "bearbeiten",
      ladenkasse: "lesen",
      anlagen: "bearbeiten",
      buchhaltung: "bearbeiten",
      steuern: "bearbeiten",
    },
  },
];

export const vorlagenFuer = (role: string): readonly Vorlage[] =>
  role === "mitarbeiter" ? VORLAGEN : role === "steuerberatung" ? VORLAGEN_STEUERBERATUNG : [];

/** Name der Vorlage, der die Rechte genau entsprechen, sonst „Eigene Rechte“ */
export const vorlagenName = (role: string, rechte: Rechte): string =>
  vorlagenFuer(role).find((vorlage) => gleicheRechte(vorlage.rechte, rechte))?.label ?? "Eigene Rechte";
