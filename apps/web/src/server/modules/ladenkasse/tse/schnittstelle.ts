import type { KassenSteuerSumme } from "@haben/core";
import { UserError } from "../../../errors.ts";

/*
 * Was die Kasse von einer TSE braucht, egal von welchem Hersteller. Ein abgebrochener Verkauf ist kein eigener Aufruf: Er
 * endet mit dem Datensatz „AVBelegabbruch“ und wird signiert wie jeder andere (DSFinV-K 2.4, Anhang B).
 */

export interface TseVorgang {
  /** Kennung des Vorgangs an der Kasse, zufällig und einmalig */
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
  beende(vorgang: TseVorgang, start: { transaktion: number; zeit: Date }, vorgangsdaten: string, signal: AbortSignal): Promise<TseEnde>;
  /** Aufzeichnungen ab diesem Signaturzähler als TAR, wie das Finanzamt sie verlangt (BSI TR-03151); null, wenn es keine neuen gibt */
  exportiere(ab: number): Promise<TseExport | null>;
  stand(): Promise<TseStand>;
  /** Meldet eine weitere Kasse an */
  meldeKasseAn(kasse: { id: string; seriennummer: string }): Promise<void>;
  /** Was die TSE zwischendurch braucht, damit es keinen Verkauf aufhält, etwa ihr täglicher Selbsttest */
  pflege?(seriennummer: string): Promise<void>;
}

/** Fehler der TSE. `wiederholen`: dieselbe Anfrage hat gleich noch einmal eine Chance, frühestens nach `warten` */
export class TseError extends UserError {
  readonly wiederholen: boolean;
  readonly warten: number;
  constructor(message: string, { wiederholen = false, warten = 0 }: { wiederholen?: boolean; warten?: number } = {}) {
    super(message);
    this.wiederholen = wiederholen;
    this.warten = warten;
  }
}

export type Steuersummen = readonly Pick<KassenSteuerSumme, "steuer" | "brutto">[];
