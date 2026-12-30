import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { UserError } from "../errors.ts";
import type { SessionUser } from "../rollen.ts";
import { hatRecht } from "./konto.ts";

/* Wer welchen Beleg per E-Mail verschickt; gilt für Versand, Planen und die Dateien dazu */

/** Angebote verschickt jeder Zugang zum Verkauf, auch die Rolle „vertrieb“ */
const OHNE_RECHT = new Set(["angebot", "nachfassen", "angebotsentwurf"]);
/** Belege ohne Forderung: Wer sie festschreiben darf, verschickt sie auch */
const OHNE_FORDERUNG = new Set(["bestaetigung", "lieferschein"]);

/** Rechnungen und Mahnungen versendet nur, wer sie abschließen darf (#607), Unterlagen am Kontakt nur, wer sie dort sieht */
export function nurAngebot(user: SessionUser, kind: string, mail?: { dateien?: { art: string }[] | undefined }) {
  if (!OHNE_RECHT.has(kind) && !hatRecht(user, "festschreiben") && !(OHNE_FORDERUNG.has(kind) && hatRecht(user, "verkauf")))
    throw new UserError(user.role === "vertrieb" ? "Rechnungen und Mahnungen versendet der Inhaber." : RECHT_FEHLT);
  if (mail?.dateien?.some((datei) => datei.art === "unterlage") && !hatRecht(user, "kontakte", "lesen"))
    throw new UserError("Für Unterlagen am Kontakt fehlt deinem Zugang das Recht.");
}
