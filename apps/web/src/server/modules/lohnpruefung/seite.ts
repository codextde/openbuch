import { DLS_LOHN_AB } from "@haben/core";
import { loadLohnbetrieb, lohnsteuerFirma } from "../lohn/index.ts";
import { lohnjahre, lohnpruefdaten } from "./daten.ts";

/** Seite Lohn › Prüfungen: was es für ein Jahr zu prüfen gibt und was vorher noch fehlt */
export async function lohnpruefungSeite(jahr: number) {
  const [jahre, daten, betrieb, firma] = await Promise.all([lohnjahre(), lohnpruefdaten(jahr), loadLohnbetrieb(), lohnsteuerFirma()]);
  const imJahr = daten.abrechnungen.filter((a) => a.jahr === jahr);
  return {
    jahr,
    jahre,
    dls: jahr >= DLS_LOHN_AB && daten.abrechnungen.length > 0,
    personen: new Set(imJahr.map((a) => a.employeeId)).size,
    abrechnungen: imJahr.length,
    berichtigt: imJahr.filter((a) => a.storniert !== null).length,
    finanzamt: firma.finanzamt,
    betriebsnummer: betrieb.betriebsnummer,
    letztePruefung: betrieb.pruefungAm && betrieb.pruefungBis ? { am: betrieb.pruefungAm, bis: betrieb.pruefungBis } : null,
    hinweise: daten.hinweise,
  };
}
