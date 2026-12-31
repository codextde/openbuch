import { DLS_LOHN_AB, DLS_LOHN_VERSION, dlsLohn, dlsLohnFelder } from "@haben/core";
import { companyFilename } from "@haben/dokumente";
import { dlsZip, elsterNummer, HABEN_VERSION } from "../archiv/index.ts";
import { loadLohnbetrieb, lohnsteuerFirma } from "../lohn/index.ts";
import { lohnpruefdaten } from "./daten.ts";
import { LohnpruefungError } from "./fehler.ts";

/** Lohnkonten eines Kalenderjahres in der Digitalen LohnSchnittstelle (§ 41 Abs. 1 Satz 7 EStG, § 4 Abs. 2a LStDV) */
export async function dlsLohnZip(jahr: number, now: Date): Promise<{ strom: AsyncGenerator<Uint8Array>; filename: string; hinweise: string[] }> {
  if (jahr < DLS_LOHN_AB) throw new LohnpruefungError(`OpenBuch rechnet Lohn ab ${DLS_LOHN_AB} ab. Für ${jahr} gibt es keine Daten.`);
  const [firma, betrieb, daten] = await Promise.all([lohnsteuerFirma(), loadLohnbetrieb(), lohnpruefdaten(jahr)]);
  if (daten.abrechnungen.length === 0) throw new LohnpruefungError(`Für ${jahr} ist noch keine Abrechnung festgeschrieben.`);
  const { name, strasse, plz, ort, finanzamt, bundesland } = firma;
  const steuernummer = elsterNummer(firma);
  const dateien = dlsLohn({
    jahr,
    software: { hersteller: "Codext GmbH", name: "OpenBuch", version: HABEN_VERSION },
    arbeitgeber: { name, strasse, plz, ort, steuernummer, finanzamt, bundesland, betriebsnummer: betrieb.betriebsnummer },
    abrechnungen: daten.abrechnungen,
    unterbrechungen: daten.unterbrechungen,
    eigene: daten.eigene,
  });
  const strom = dlsZip(
    {
      jahr,
      lieferant: { name, ort, kommentar: `Digitale LohnSchnittstelle ${DLS_LOHN_VERSION}, Lohn ${jahr}, aus OpenBuch ${HABEN_VERSION}` },
      medium: `Lohn ${jahr}`,
      tabellen: dateien.map(({ datei, csv }) => ({ path: `${datei.toLowerCase()}.csv`, name: datei, felder: dlsLohnFelder(datei), csv })),
    },
    now,
  );
  const hinweise = [
    ...(/^\d{13}$/.test(steuernummer) ? [] : ["Die Steuernummer für den Lohn hat nicht das Format des Finanzamts. Prüf sie unter Einstellungen › Lohn."]),
    ...daten.hinweise,
  ];
  return { strom, filename: companyFilename(`DLS-Lohn-${jahr}`, name, "zip"), hinweise };
}
