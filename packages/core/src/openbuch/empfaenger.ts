import type { KommunikationEintrag } from "../kommunikation.ts";

/*
 * Empfänger eines Belegs, der vom Kontakt abweicht: eine weitere Rechnungsanschrift des Kunden oder ein Einmalkunde, den
 * niemand als Kontakt speichert. Editor und Server rechnen mit demselben wirksamen Kontakt weiter.
 */

export interface BelegEmpfaenger {
  name: string;
  adresszusatz?: string | undefined;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
  /** Statt der Adressen am Kontakt; leer oder fehlt = die des Kontakts */
  email?: string | undefined;
  /** Nur beim Einmalkunden; ein Kontakt behält seine */
  ustId?: string | undefined;
  gln?: string | undefined;
}

interface MitAnschrift {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
  ustId: string;
  adresszusatz?: string;
  vatTerritory?: unknown;
  email?: string;
  kommunikation?: KommunikationEintrag[];
}

/** Der Kontakt, wie ihn der Beleg nennt; ohne eigenen Empfänger unverändert */
export function mitEmpfaenger<C extends MitAnschrift>(contact: C, empfaenger: BelegEmpfaenger | null | undefined): C {
  if (!empfaenger) return contact;
  const { name, adresszusatz = "", strasse, plz, ort, land, email, ustId } = empfaenger;
  const gleicherOrt = land === contact.land && plz === contact.plz;
  return {
    ...contact,
    name,
    adresszusatz,
    strasse,
    plz,
    ort,
    land,
    // Das bestätigte Umsatzsteuer-Sondergebiet gehört zur Anschrift des Kontakts
    ...(gleicherOrt ? {} : { vatTerritory: null }),
    ...(ustId ? { ustId } : {}),
    ...(email ? { email, kommunikation: [{ art: "email", zweck: "allgemein", wert: email }] } : {}),
  };
}
