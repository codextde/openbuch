import { UserError } from "../../errors.ts";

export class AkteError extends UserError {}
export const fehler = (meldung: string): AkteError => new AkteError(meldung);
