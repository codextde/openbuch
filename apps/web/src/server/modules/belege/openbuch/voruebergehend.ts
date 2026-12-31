import { DocumentError } from "../document-error.ts";

/**
 * Eine Datei ließ sich gerade nicht verarbeiten, etwa weil zu viele andere warteten oder der Prozess dafür nicht startete. Über die
 * Datei selbst sagt das nichts: Wer von selbst ablegt, versucht es später noch einmal, statt sie als unbrauchbar zu überspringen.
 */
export class VoruebergehenderFehler extends DocumentError {}
