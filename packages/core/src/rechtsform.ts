/**
 * Rechtsform des Unternehmens. Sie bestimmt, wohin Geld zwischen Unternehmen und Inhaber bzw. Gesellschafter gebucht wird
 * und welche Erklärungen es gibt: Ein Einzelunternehmen hat Privatkonten, EÜR und Einkommensteuer. Eine Kapitalgesellschaft
 * (GmbH, UG) hat kein Privat; was zwischen ihr und dem Gesellschafter fließt, steht auf dem Gesellschafter-Verrechnungskonto.
 * Personengesellschaften (GbR, PartG, OHG, KG, GmbH & Co. KG) verwenden Einlagen und Entnahmen je Gesellschafter; die
 * Gewinnanteile werden gesondert und einheitlich festgestellt (§ 180 AO). Die eG ist eine Körperschaft (§ 1 Abs. 1 Nr. 2 KStG).
 */
export const RECHTSFORMEN = {
  einzelunternehmen: "Einzelunternehmen",
  ek: "Eingetragene Kaufleute (e.K.)",
  gbr: "GbR",
  partg: "Partnerschaft (PartG)",
  ohg: "OHG",
  kg: "KG",
  gmbh_co_kg: "GmbH & Co. KG",
  gmbh: "GmbH",
  ug: "UG (haftungsbeschränkt)",
  eg: "Genossenschaft (eG)",
  ltd: "Limited (Ltd.)",
} as const;

export type Rechtsform = keyof typeof RECHTSFORMEN;

export const RECHTSFORM_KEYS = Object.keys(RECHTSFORMEN) as [Rechtsform, ...Rechtsform[]];

/** Die Handelsregistereintragung ändert den Inhaber und die Privatkonten des Einzelunternehmens nicht (#677). */
export function isEinzelunternehmen(rechtsform: Rechtsform): rechtsform is "einzelunternehmen" | "ek" {
  return rechtsform === "einzelunternehmen" || rechtsform === "ek";
}

/** OHG, KG und GmbH & Co. KG: Kaufleute kraft Rechtsform (§ 6 Abs. 1, §§ 105, 161 HGB), sie bilanzieren immer (§§ 238, 242 HGB; § 140 AO) */
export function isPersonenhandelsgesellschaft(rechtsform: Rechtsform): rechtsform is "ohg" | "kg" | "gmbh_co_kg" {
  return rechtsform === "ohg" || rechtsform === "kg" || rechtsform === "gmbh_co_kg";
}

/** Gesellschaft mit Mitunternehmern (§ 15 Abs. 1 Satz 1 Nr. 2, § 18 Abs. 4 EStG): Konten, Gewinn und Steuer stehen je Gesellschafter */
export function isPersonengesellschaft(rechtsform: Rechtsform): rechtsform is "gbr" | "partg" | "ohg" | "kg" | "gmbh_co_kg" {
  return rechtsform === "gbr" || rechtsform === "partg" || isPersonenhandelsgesellschaft(rechtsform);
}

/** Nur hier gibt es Kommanditisten (§ 161 Abs. 1 HGB) */
export function isKommanditgesellschaft(rechtsform: Rechtsform): rechtsform is "kg" | "gmbh_co_kg" {
  return rechtsform === "kg" || rechtsform === "gmbh_co_kg";
}

/**
 * Einkunftsart, die mit der Rechtsform feststeht oder naheliegt: Handelsgewerbe bei e.K., OHG und KG, gewerbliche Prägung der
 * GmbH & Co. KG (§ 15 Abs. 3 Nr. 2 EStG), freie Berufe in der PartG (§ 1 Abs. 1 PartGG). Fest ist sie nur beim e.K. und bei
 * der GmbH & Co. KG (`einkunftsartFest`): Eine OHG oder KG darf seit 2024 auch freiberuflich tätig sein (§ 107 Abs. 1 HGB).
 */
export function einkunftsartVorgabe(rechtsform: Rechtsform): "gewerbe" | "selbstaendig" | null {
  if (rechtsform === "partg") return "selbstaendig";
  return rechtsform === "ek" || isPersonenhandelsgesellschaft(rechtsform) ? "gewerbe" : null;
}
export const einkunftsartFest = (rechtsform: Rechtsform): boolean => rechtsform === "ek" || rechtsform === "gmbh_co_kg";

/**
 * Wechsel, nach dem die bisherigen Buchungen unverändert gelten: derselbe Rechtsträger mit denselben Konten. Einzelunternehmen
 * und e.K.; GbR und PartG; OHG, KG und GmbH & Co. KG untereinander (§ 105 Abs. 1, § 161 Abs. 1 HGB, die Gesellschaft bleibt
 * bestehen). Zwischen beiden Gruppen nur mit Bilanzbeginn (`bilanz`): Eine OHG kennt keine EÜR.
 */
export function rechtsformBuchungsgleich(von: Rechtsform, nach: Rechtsform, bilanz = false): boolean {
  if (von === nach || (isEinzelunternehmen(von) && isEinzelunternehmen(nach))) return true;
  if (!isPersonengesellschaft(von) || !isPersonengesellschaft(nach)) return false;
  return bilanz || isPersonenhandelsgesellschaft(von) === isPersonenhandelsgesellschaft(nach);
}

/**
 * GmbH und UG sind Kapitalgesellschaften (§ 1 Abs. 1 Nr. 1 KStG), sie bilanzieren und haben keine Privatsphäre. Die eG zählt
 * hier mit: ebenfalls Körperschaft (§ 1 Abs. 1 Nr. 2 KStG), Formkaufmann (§ 17 Abs. 2 GenG) und ohne Privatkonten.
 * Ebenso die Limited mit Geschäftsleitung in Deutschland: Sie versteuert ihr Einkommen als Körperschaft, auch wenn das deutsche
 * Gesellschaftsrecht sie nicht anerkennt (§ 1 Abs. 1, § 8 Abs. 1 Satz 4 KStG).
 * Was nur für GmbH und UG gilt (Stammkapital, Ausschüttung nach GmbHG), fragt isGmbhOderUg.
 */
export function isKapitalgesellschaft(rechtsform: Rechtsform): rechtsform is "gmbh" | "ug" | "eg" | "ltd" {
  return isGmbhOderUg(rechtsform) || rechtsform === "eg" || rechtsform === "ltd";
}

/** GmbH und UG nach dem GmbHG, ohne Genossenschaft */
export function isGmbhOderUg(rechtsform: Rechtsform): rechtsform is "gmbh" | "ug" {
  return rechtsform === "gmbh" || rechtsform === "ug";
}

/** Ob es in dieser Rechtsform einen Privatanteil gibt (Prozent am Beleg oder Privatentnahme, #1975); GmbH, UG und eG kennen kein Privat */
export function privatZulaessig(rechtsform: Rechtsform): boolean {
  return !isKapitalgesellschaft(rechtsform);
}

/** Bezeichnungen für Geld zwischen Unternehmen und Inhaber bzw. Gesellschafter, je nach Rechtsform */
export interface OwnerLabels {
  /** Bankumsatz ohne Rechnung oder Beleg */
  bank: string;
  /** Beleg, den der Inhaber bzw. Gesellschafter aus eigenem Geld bezahlt hat */
  documentPaid: string;
  /** Kassenbuch: Geld in die Kasse und aus der Kasse */
  cashIn: string;
  cashOut: string;
}

const PERSON_LABELS: OwnerLabels = {
  bank: "Privat (Entnahme oder Einlage)",
  documentPaid: "Privat bezahlt (Privateinlage)",
  cashIn: "Einlage",
  cashOut: "Entnahme",
};

const GESELLSCHAFT_LABELS: OwnerLabels = {
  bank: "Gesellschafter (Verrechnungskonto)",
  documentPaid: "Vom Gesellschafter ausgelegt (Verrechnungskonto)",
  cashIn: "Vom Gesellschafter",
  cashOut: "An den Gesellschafter",
};

const MITGLIED_LABELS: OwnerLabels = {
  bank: "Mitglied (Verrechnungskonto)",
  documentPaid: "Vom Mitglied ausgelegt (Verrechnungskonto)",
  cashIn: "Vom Mitglied",
  cashOut: "An das Mitglied",
};

export function ownerLabels(rechtsform: Rechtsform): OwnerLabels {
  if (rechtsform === "eg") return MITGLIED_LABELS;
  return isKapitalgesellschaft(rechtsform) ? GESELLSCHAFT_LABELS : PERSON_LABELS;
}
