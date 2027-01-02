import type { Cents } from "@haben/core";
import { UserError } from "../../../errors.ts";

/*
 * Was die Kasse von einem Anbieter für Kartengeräte braucht. Nur er weiß, ob die Karte belastet ist: Ein Verkauf endet erst
 * mit „bezahlt“, und „gescheitert“ heißt, dass auch später nichts mehr abgebucht wird.
 */

export interface Kartengeraet {
  id: string;
  name: string;
  umgebung: "test" | "echt";
  /** Warum es gerade nicht geht; leer, wenn es bereit ist */
  hinweis: string;
}

export type Kartenstand = { stand: "laeuft"; hinweis: string } | { stand: "bezahlt" } | { stand: "gescheitert"; grund: string };

export interface Kartenanbieter {
  name: string;
  geraete(): Promise<Kartengeraet[]>;
  /** Koppelt ein neues Gerät mit dem Code auf seinem Bildschirm; fehlt, wenn das beim Anbieter selbst geschieht */
  kopple?(code: string, name: string): Promise<void>;
  /** Schickt den Betrag ans Gerät. `merke` speichert die Kennung, sobald es sie gibt, damit sie einen Absturz übersteht */
  starte(zahlung: { id: string; betrag: Cents; zweck: string }, merke: (kennung: string) => Promise<void>): Promise<void>;
  stand(zahlung: { kennung: string; betrag: Cents }): Promise<Kartenstand>;
  /** Bricht am Gerät ab. Ob es noch rechtzeitig war, sagt danach `stand` */
  brichAb(kennung: string | null): Promise<void>;
  /** Ohne Kennung ist sicher nichts am Gerät angekommen */
  ohneKennungNichtGestartet: boolean;
}

/** Der Anbieter hat die Anfrage gelesen und abgelehnt: Am Gerät ist nichts passiert */
export class KarteAbgelehntError extends UserError {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Keine brauchbare Antwort; was am Gerät geschehen ist, weiß die Kasse nicht */
export class KarteUnklarError extends UserError {}
