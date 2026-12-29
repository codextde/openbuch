import type { BelegEmpfaenger } from "@haben/core";
import type { DeliveryAddress } from "@haben/dokumente";

/* Weitere Anschriften eines Kontakts: wofür sie gelten und was davon in einen Beleg geht */

export const ANSCHRIFT_ARTEN = ["lieferung", "rechnung", "beides"] as const;
export type AnschriftArt = (typeof ANSCHRIFT_ARTEN)[number];

export const ANSCHRIFT_ART_LABEL: Record<AnschriftArt, string> = { lieferung: "Lieferung", rechnung: "Rechnung", beides: "Lieferung und Rechnung" };

/** Gespeicherte Anschrift am Kontakt (contacts.lieferanschriften); ohne `art` eine Lieferanschrift */
export interface WeitereAnschrift extends DeliveryAddress {
  vorgabe: boolean;
  bezeichnung?: string | undefined;
  art?: AnschriftArt | undefined;
  /** Nur bei Rechnungen: dahin geht der Beleg statt an die Adressen des Kontakts */
  email?: string | undefined;
}

export const fuerLieferung = (anschrift: WeitereAnschrift): boolean => anschrift.art !== "rechnung";
export const fuerRechnung = (anschrift: WeitereAnschrift): boolean => anschrift.art === "rechnung" || anschrift.art === "beides";

/** Kopie für den Beleg, ohne was nur am Kontakt steht */
export function lieferanschriftFuerBeleg({
  vorgabe: _vorgabe,
  bezeichnung: _bezeichnung,
  art: _art,
  email: _email,
  gln,
  ...anschrift
}: WeitereAnschrift): DeliveryAddress {
  return { ...anschrift, ...(gln ? { gln } : {}) };
}

export function empfaengerAusAnschrift({ name, adresszusatz, strasse, plz, ort, land, email, gln }: WeitereAnschrift): BelegEmpfaenger {
  return { name, adresszusatz: adresszusatz ?? "", strasse, plz, ort, land, email: email ?? "", ustId: "", gln: gln ?? "" };
}

/** Rechnungsanschrift, die am Kontakt als Vorgabe markiert ist; sonst null = die Anschrift des Kontakts */
export function rechnungsVorgabe(anschriften: readonly WeitereAnschrift[] | undefined): BelegEmpfaenger | null {
  const vorgabe = anschriften?.find((a) => a.vorgabe && fuerRechnung(a));
  return vorgabe ? empfaengerAusAnschrift(vorgabe) : null;
}

/** Angaben für das Formular „Neuer Kunde“ aus einem Empfänger, den es nur am Beleg gibt */
export function kontaktAusEmpfaenger({ name, adresszusatz, strasse, plz, ort, land, email, ustId }: BelegEmpfaenger) {
  return { name, adresszusatz: adresszusatz ?? "", strasse, plz, ort, land, email: email ?? "", ustId: ustId ?? "" };
}

const FELDER = ["name", "adresszusatz", "strasse", "plz", "ort", "land", "email", "ustId", "gln"] as const;

export const gleicherEmpfaenger = (a: BelegEmpfaenger, b: BelegEmpfaenger): boolean => FELDER.every((feld) => (a[feld] ?? "") === (b[feld] ?? ""));
