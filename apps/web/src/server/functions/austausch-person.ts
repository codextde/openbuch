import { seiteVon } from "../../openbuch/austausch/begriffe.ts";
import type { Person } from "../modules/austausch/index.ts";
import type { SessionUser } from "../rollen.ts";

/** Wer im Austausch schreibt; die Seite folgt aus der Rolle des Zugangs */
export const person = ({ id, name, konto, role }: SessionUser): Person => ({ id, name, seite: seiteVon(konto ?? role) });
