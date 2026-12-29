import { type Bereich, type Rechte, reicht, type Stufe, wirksameRechte } from "../../openbuch/rechte/bereiche.ts";
import { darf, type Rolle, type Zugriff } from "../../lib/rollen.ts";
import { UserError } from "../errors.ts";
import { freigeben, RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { bereichDerFunktion, bereichDerRoute, type FunktionsAngaben } from "./zuordnung.ts";

/*
 * Rechte eines angemeldeten Kontos je Anfrage entscheiden und im Handler nachfragen, ohne Datenbank (laden: sitzung.ts).
 * Functions und Routen fragen mit `hatRecht` und `verlangeRecht`, wo sie Daten eines zweiten Bereichs berühren.
 */

/** Was sessionUser an jedes Konto hängt */
export interface KontoRechte {
  /** Rolle des Zugangs. `role` ist im Handler die Ansicht: „inhaber“, wo die Person im Bereich bearbeiten darf */
  konto?: Rolle;
  rechte?: Rechte;
  /** Die Anfrage darf nur lesen, obwohl `role` die Ansicht des Inhabers zeigt */
  nurLesen?: boolean;
  /** Steuerberatung ohne Passkey oder zweiten Faktor in dieser Sitzung: ihre Rechte gelten nur lesend */
  schwach?: boolean;
}

type Konto = { role: Rolle } & KontoRechte;

/** Das Konto, wie der Handler es sieht, oder null, wenn es die Anfrage nicht stellen darf */
function mitAnsicht<U extends Konto>(user: U, zugriff: Zugriff, angabe: string | undefined, method: string): (U & KontoRechte) | null {
  const verlangt: Stufe = method === "GET" || method === "HEAD" ? "lesen" : "bearbeiten";
  const frei = freigeben(user, zugriff, angabe, verlangt);
  return frei && { ...user, role: frei.ansicht, nurLesen: frei.nurLesen };
}

export const fuerFunktion = <U extends Konto>(user: U, zugriff: Zugriff, meta: Partial<FunktionsAngaben> | undefined, method: string) =>
  mitAnsicht(user, zugriff, bereichDerFunktion(meta), method);

export const fuerRoute = <U extends Konto>(user: U, zugriff: Zugriff, request: Request) =>
  mitAnsicht(user, zugriff, bereichDerRoute(new URL(request.url).pathname), request.method);

/** Ob das Konto ein Recht hat; Inhaber haben jedes. Für Stellen, an denen eine Funktion Daten zweier Bereiche berührt */
export const hatRecht = (user: Konto, bereich: Bereich, stufe: Stufe = "bearbeiten"): boolean =>
  (user.konto ?? user.role) === "inhaber" || reicht(wirksameRechte(user.konto ?? user.role, user.rechte ?? {}), bereich, stufe);

export function verlangeRecht(user: Konto, bereich: Bereich, stufe: Stufe = "bearbeiten"): void {
  if (!hatRecht(user, bereich, stufe)) throw new UserError(RECHT_FEHLT);
}

/** Uploads in Teilen legen eine Datei nur ab; was damit geschieht, prüft die Funktion danach */
export const darfHochladen = (user: Konto): boolean =>
  (user.konto ?? user.role) === "inhaber" || Object.values(wirksameRechte(user.konto ?? user.role, user.rechte ?? {})).includes("bearbeiten");

/**
 * Rolle, mit der ein Handler einen zweiten Bereich zeigt: „inhaber“ nur, wenn das Konto auch dort bearbeiten (oder mit `stufe`
 * lesen) darf. `role` hilft hier nicht: Sie ist die Ansicht des ersten Bereichs.
 */
export function ansichtIn(user: Konto, bereich: Bereich, stufe?: Stufe): Rolle {
  if (hatRecht(user, bereich, stufe)) return "inhaber";
  const konto = user.konto ?? user.role;
  return konto === "mitarbeiter" && hatRecht(user, bereich, "lesen") ? "steuerberatung" : konto;
}

/** Ob das Konto den Bereich sehen darf: mit dem Recht darauf oder als Steuerberatung mit ihrem Lesezugang */
export const siehtBereich = (user: Konto, bereich: Bereich): boolean => darf(ansichtIn(user, bereich, "lesen"), "lesen");
