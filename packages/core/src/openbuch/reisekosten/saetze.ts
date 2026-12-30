import type { Cents } from "../../money.ts";

/**
 * Sätze für Reisekosten. Verpflegung im Inland steht in pauschalen.ts, im Ausland in auslandspauschalen.ts, der Kilometersatz in
 * kilometergeld.ts. „BMF 2026“ ist das BMF-Schreiben vom 22. Dezember 2026 zur steuerlichen Behandlung der Reisekosten von Arbeitnehmern;
 * es gilt ab 1. Januar 2026 und ersetzt das vom 25. November 2020 (BStBl I S. 1228), dessen Beträge und Regeln hier dieselben sind.
 */

/** Mahlzeiten, die der Betrieb stellt oder bezahlt, kürzen die Pauschale (§ 9 Abs. 4a Satz 8 EStG); Anteil am Satz für 24 Stunden in Prozent */
export const MAHLZEIT_KUERZUNG = { fruehstueck: 20, mittag: 40, abend: 40 } as const;

export type Mahlzeit = keyof typeof MAHLZEIT_KUERZUNG;

export const MAHLZEITEN = Object.keys(MAHLZEIT_KUERZUNG) as [Mahlzeit, ...Mahlzeit[]];

export const MAHLZEIT_LABEL: Record<Mahlzeit, string> = { fruehstueck: "Frühstück", mittag: "Mittagessen", abend: "Abendessen" };

/** Bis zu diesem Preis ist eine gestellte Mahlzeit üblich (§ 8 Abs. 2 Satz 8 EStG); darüber ist sie Arbeitslohn und kürzt nicht (BMF 2026 Rn. 87) */
export const MAHLZEIT_HOECHSTPREIS: Cents = 6000;

/** Pauschbetrag je Übernachtung im Inland, nur als Erstattung an Beschäftigte (R 9.7 Abs. 3 Satz 1 LStR, BMF 2026 Rn. 127) */
export const UEBERNACHTUNG_INLAND: Cents = 2000;

/** Übernachtung im Fahrzeug (§ 9 Abs. 1 Satz 3 Nr. 5b EStG, für Betriebsausgaben § 4 Abs. 10 EStG): je Tag, seit 2024 9 €, davor 8 € */
export const fahrzeugPauschale = (jahr: number): Cents => (jahr >= 2024 ? 900 : jahr >= 2020 ? 800 : 0);

/** Nach drei Monaten am selben Einsatzort gibt es keine Pauschale mehr (§ 9 Abs. 4a Satz 6 EStG) */
export const DREIMONATSFRIST_MONATE = 3;

/** So lange muss die Tätigkeit dort ruhen, damit die drei Monate neu beginnen (§ 9 Abs. 4a Satz 7 EStG) */
export const DREIMONATSFRIST_PAUSE_TAGE = 28;

/** Eintägig oder über Nacht ohne Übernachtung: mehr als 8 Stunden (§ 9 Abs. 4a Satz 3 Nr. 3 EStG) */
export const MINDESTABWESENHEIT_MINUTEN = 8 * 60;

export const VOLLER_TAG_MINUTEN = 24 * 60;
