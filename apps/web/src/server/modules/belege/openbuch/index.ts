/* Eigene Teile von OpenBuch an den Belegen; nach außen gehen sie über die index.ts des Moduls */
export { eRechnungAmBeleg, eRechnungAnhang, eRechnungXmlDatei, type ERechnungAmBeleg } from "./e-rechnung.ts";
export { anforderungen, anforderungEntwurf, anforderungSchema, korrekturAnfordern, pruefbericht } from "./korrektur-anfordern.ts";
export { ersatzAngaben, type ErsatzAngaben, ersetzeBeleg, korrekturdatei, moeglicherVorgaenger, type Ersatz, type Vorgaenger } from "./ersetzen.ts";
export { belegZusatz } from "./detail.ts";
export { eigenbelegErfassen, type EigenbelegInput, eigenbelegSchema, type EigenbelegErgebnis } from "./eigenbeleg.ts";
export { ohneVorsteuer } from "./vorsteuer.ts";
export { belegdateiAlsPdf } from "./dateien.ts";
