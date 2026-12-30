import type { Rolle } from "../../lib/rollen.ts";
import type { Bereich } from "../../openbuch/rechte/bereiche.ts";
import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { seitenAnsicht } from "../../openbuch/rechte/seiten.ts";
import { UserError } from "../errors.ts";
import { darfHochladen, hatRecht, type KontoRechte } from "./konto.ts";
import { type Sicht, sichtVon } from "./sicht.ts";

/** Wer Zeitleiste, Aufgaben, Kommentare und Benachrichtigungen ansieht: das Konto einer Anfrage oder eine Person, der ein Lauf etwas meldet */
export interface Betrachter {
  id: string;
  /** Gehört zur Firma. Internes sehen Steuerberatung und „vertrieb“ auch mit Rechten nicht; mit der Steuerberatung spricht man im Austausch */
  intern: boolean;
  sieht: Sicht;
  bearbeitet: (bereich: Bereich) => boolean;
  /** Hat irgendwo mehr als ein Leserecht */
  schreibt: boolean;
  /** Ob sich die Seite öffnen lässt, auch mit Suchteil und Anker */
  oeffnet: (pfad: string) => boolean;
}

export function betrachter(user: { id: string; role: Rolle } & KontoRechte): Betrachter {
  const konto = user.konto ?? user.role;
  return {
    id: user.id,
    intern: konto === "inhaber" || konto === "mitarbeiter",
    sieht: sichtVon(user),
    bearbeitet: (bereich) => hatRecht(user, bereich),
    schreibt: darfHochladen(user),
    oeffnet: (pfad) => seitenAnsicht({ role: konto, rechte: user.rechte ?? {} }, pfad.replace(/[?#].*$/, "")) !== null,
  };
}

/** Bricht ab, wenn die Person etwas nicht sehen oder ändern darf */
export function verlange(erlaubt: boolean): void {
  if (!erlaubt) throw new UserError(RECHT_FEHLT);
}
