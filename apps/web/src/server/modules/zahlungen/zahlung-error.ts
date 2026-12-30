import { UserError } from "../../errors.ts";

/** Fehler beim Bezahlen, die die Person lesen soll */
export class ZahlungError extends UserError {}
