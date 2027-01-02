import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { UserError } from "../errors.ts";
import type { SessionUser } from "../rollen.ts";
import { hatRecht } from "./konto.ts";

/* Wer welchen Beleg per E-Mail verschickt; gilt für Versand, Planen und die Dateien dazu. Unterlagen am Kontakt: geplante-dateien.ts */

/** Angebote verschickt jeder Zugang zum Verkauf, auch die Rolle „vertrieb“ */
const OHNE_RECHT = new Set(["angebot", "nachfassen", "angebotsentwurf"]);
/** Belege ohne Forderung: Wer sie festschreiben darf, verschickt sie auch */
const OHNE_FORDERUNG = new Set(["auftragsbestaetigung", "abrufbestaetigung", "lieferschein"]);

/** Rechnungen und Mahnungen versendet nur, wer sie abschließen darf (#607) */
export function nurAngebot(user: SessionUser, kind: string) {
  if (!OHNE_RECHT.has(kind) && !hatRecht(user, "festschreiben") && !(OHNE_FORDERUNG.has(kind) && hatRecht(user, "verkauf")))
    throw new UserError(user.role === "vertrieb" ? "Auftragsbestätigungen, Rechnungen und Mahnungen versendet der Inhaber." : RECHT_FEHLT);
}
