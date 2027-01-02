import type { KassenSteuerSumme } from "@haben/core";
import { UserError } from "../../../errors.ts";

/*
 * Was die Kasse von einer TSE braucht, egal von welchem Hersteller. Ein abgebrochener Verkauf ist kein eigener Aufruf: Er
 * endet mit dem Datensatz „AVBelegabbruch“ und wird signiert wie jeder andere (DSFinV-K 2.4, Anhang B).
 */

export interface TseVorgang {
  /** Kennung des Vorgangs bei der TSE; vergibt der Server, nie der Browser */
  id: string;
  /** Kennung und Seriennummer der Kasse, wie die TSE sie kennt */
  kasseId: string;
  seriennummer: string;
}

export interface TseStart {
  transaktion: number;
  /** Zeit der TSE */
  zeit: Date;
  antwort: unknown;
}

export interface TseEnde extends TseStart {
  startzeit: Date;
  zaehler: number;
  signatur: string;
  /** Der Datensatz, den die TSE signiert hat */
  vorgangsdaten: string;
  /** Die TSE hielt den Vorgang schon für beendet, und das ist ihre gespeicherte Antwort: Ob sie zu uns gehört, zeigt erst die Signatur */
  nachgeholt?: boolean;
}

/** Was die TSE signiert: die Art des Vorgangs und seine Daten (processType und processData, DSFinV-K 2.4, Anhang I) */
export interface TseInhalt {
  art: string;
  daten: string;
}

export interface TseStand {
  umgebung: "test" | "echt";
  /** Bereit zum Signieren; sonst sagt `hinweis`, warum nicht */
  bereit: boolean;
  hinweis: string;
  seriennummer: string;
  schluessel: string;
  algorithmus: string;
  zeitformat: string;
  zertifikat: string;
  zertifikatBis: string | null;
  bsiId: string;
}

export interface TseExport {
  tar: Uint8Array;
  /** Erster und letzter Signaturzähler darin */
  von: number;
  bis: number;
}

export interface TseVerbindung {
  /** Beginnt den Vorgang. Derselbe Vorgang noch einmal liefert die erste Antwort, wenn die TSE das kann */
  starte(vorgang: TseVorgang, signal: AbortSignal): Promise<TseStart>;
  beende(vorgang: TseVorgang, start: { transaktion: number; zeit: Date }, inhalt: TseInhalt, signal: AbortSignal): Promise<TseEnde>;
  /** Aufzeichnungen ab diesem Signaturzähler als TAR, wie das Finanzamt sie verlangt (BSI TR-03151); null, wenn es keine neuen gibt */
  exportiere(ab: number): Promise<TseExport | null>;
  stand(): Promise<TseStand>;
  /** Meldet eine weitere Kasse an */
  meldeKasseAn(kasse: { id: string; seriennummer: string }): Promise<void>;
  /** Meldet die Kasse mit dem gespeicherten Zugang neu an. Eine TSE, die sie noch als angemeldet führt, fragt ihn sonst nicht */
  pruefeZugang?(seriennummer: string): Promise<void>;
  /** Was die TSE zwischendurch braucht, damit es keinen Verkauf aufhält, etwa ihr täglicher Selbsttest */
  pflege?(seriennummer: string): Promise<void>;
}

/** Was bei einer TSE hilft, die nie wieder signiert */
export const NEUE_TSE = "Richte eine neue TSE ein und wechsle die Kasse dorthin.";

export interface TseFehlerart {
  /** Dieselbe Anfrage hat gleich noch einmal eine Chance, frühestens nach `warten` */
  wiederholen?: boolean;
  warten?: number;
  /**
   * Die TSE läuft, sie lehnt nur unsere Anfrage ab: falscher Zugang, falsche PIN, falsche Kennung. Oder sie ist am Ende, und
   * das war abzusehen: Zertifikat abgelaufen, abgeschaltet. Beides ist kein Ausfall (AEAO zu § 146a, Nr. 1.14), die Kasse
   * verkauft damit nicht.
   */
  abgelehnt?: boolean;
  /** Diese Transaktion endet nicht mehr mit unserer Signatur; eine neue mit einer neuen Kennung kann es */
  verbraucht?: boolean;
}

/** Fehler im Umgang mit der TSE */
export class TseError extends UserError {
  readonly wiederholen: boolean;
  readonly warten: number;
  readonly abgelehnt: boolean;
  readonly verbraucht: boolean;
  constructor(message: string, { wiederholen = false, warten = 0, abgelehnt = false, verbraucht = false }: TseFehlerart = {}) {
    super(message);
    this.wiederholen = wiederholen;
    this.warten = warten;
    this.abgelehnt = abgelehnt;
    this.verbraucht = verbraucht;
  }
}

/** Die TSE hat den Vorgang beendet, aber nicht mit dem, was OpenBuch geschickt hat */
export const fremdesEnde = () => new TseError("Diesen Vorgang hat jemand an der TSE beendet, nicht OpenBuch.", { abgelehnt: true, verbraucht: true });

export type Steuersummen = readonly Pick<KassenSteuerSumme, "steuer" | "brutto">[];
