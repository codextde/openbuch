import { isGmbhOderUg, RECHTSFORMEN, type Rechtsform } from "./rechtsform.ts";

/*
 * Pflichtangaben einer GmbH oder UG auf Geschäftsbriefen nach § 35a Abs. 1 GmbHG: Rechtsform und Sitz, Registergericht
 * des Sitzes und Nummer der Eintragung ins Handelsregister, alle Geschäftsführer und, falls ein Aufsichtsrat mit
 * Vorsitzendem gebildet ist, dessen Vorsitzender, jeweils mit Familiennamen und mindestens einem ausgeschriebenen
 * Vornamen. Rechnungen und E-Mails an einen bestimmten Empfänger sind Geschäftsbriefe in diesem Sinn.
 * Angaben zum Kapital sind nicht Pflicht (§ 35a Abs. 1 Satz 2 GmbHG: nur wenn überhaupt welche gemacht werden);
 * Haben macht keine. Fehlende Angaben setzt das Registergericht mit Zwangsgeld durch (§ 79 Abs. 1 GmbHG).
 * Einzelkaufleute nennen Firma mit Zusatz nach § 19 HGB, Ort der Handelsniederlassung und Handelsregister (§ 37a HGB).
 * Personengesellschaften, PartG und eG: PFLICHTANGABEN unten.
 * Quellen: https://www.gesetze-im-internet.de/gmbhg/__35a.html und https://www.gesetze-im-internet.de/hgb/__37a.html
 */

/** Rechtsgrundlage und Umfang der Pflichtangaben je Rechtsform; die GbR hat keine */
export const PFLICHTANGABEN: Partial<
  Record<Rechtsform, { grundlage: string; leitung?: "geschaeftsfuehrung" | "vorstand"; komplementaerin?: true; zweigniederlassung?: true }>
> = {
  ek: { grundlage: "§ 37a HGB" },
  partg: { grundlage: "§ 7 Abs. 3 PartGG" },
  ohg: { grundlage: "§ 125 HGB" },
  kg: { grundlage: "§§ 125, 177a HGB" },
  // Haftet keine natürliche Person: dazu die Firma der Komplementärin mit ihren Angaben nach § 35a GmbHG (§ 125 Abs. 1 Satz 2, § 177a HGB)
  gmbh_co_kg: { grundlage: "§§ 125, 177a HGB", leitung: "geschaeftsfuehrung", komplementaerin: true },
  gmbh: { grundlage: "§ 35a GmbHG", leitung: "geschaeftsfuehrung" },
  ug: { grundlage: "§ 35a GmbHG", leitung: "geschaeftsfuehrung" },
  eg: { grundlage: "§ 25a GenG", leitung: "vorstand" },
  // Sitz und Register im Gründungsstaat und dazu das Register der deutschen Zweigniederlassung
  ltd: { grundlage: "§ 35a Abs. 4 GmbHG", leitung: "geschaeftsfuehrung", zweigniederlassung: true },
};

/**
 * Firmenname mit Namenszusatz in einer Zeile (#1361), etwa „Lindenwerk Design, Inh. Max Mustermann“, für Stellen mit nur einem
 * Feld für den Namen (E-Rechnung BT-27, Erkennung eigener Rechnungen)
 */
export const nameMitZusatz = (name: string, zusatz: string | undefined): string => (zusatz ? `${name}, ${zusatz}` : name);

/** Pflichtangaben für den Fuß von Rechnung, Angebot, Mahnung und anderen Briefen sowie für E-Mails */
export interface LegalInfo {
  /** Einzelkaufleute: Handelsniederlassung und Register nach § 37a HGB, keine Geschäftsführung. */
  soleTrader?: boolean;
  /** Nur gesetzt, wenn der Firmenname die Rechtsform nicht schon nennt */
  legalForm?: string;
  /** Sitz laut Gesellschaftsvertrag bzw. Ort der Handelsniederlassung beim e.K. */
  seat: string;
  registerCourt: string;
  registerNumber: string;
  managingDirectors: string[];
  supervisoryBoardChair?: string;
  /** OHG, KG und PartG: nur Sitz und Register */
  registerOnly?: boolean;
  /** eG: managingDirectors nennt den Vorstand */
  board?: boolean;
  /** GmbH & Co. KG: Firma und Register der Komplementärin, managingDirectors sind ihre Geschäftsführer */
  generalPartner?: { name: string; seat: string; registerCourt: string; registerNumber: string };
  /** Limited: deutsche Zweigniederlassung mit ihrem Register; seat und registerCourt stehen für den Gründungsstaat */
  branch?: { seat: string; registerCourt: string; registerNumber: string };
}

/** Was aus den Firmendaten in die Pflichtangaben eingeht */
export interface LegalInfoSource {
  name: string;
  rechtsform: Rechtsform;
  sitz: string;
  ort: string;
  registergericht: string;
  registernummer: string;
  /** Ein Name je Zeile */
  geschaeftsfuehrer: string;
  aufsichtsratVorsitz: string;
  /** GmbH und UG vor der Eintragung ins Handelsregister (§ 11 Abs. 1 GmbHG) */
  inGruendung?: boolean;
  komplementaerin?: string;
  komplementaerinSitz?: string;
  komplementaerinRegistergericht?: string;
  komplementaerinRegisternummer?: string;
  zweigniederlassung?: string;
  zweigniederlassungRegistergericht?: string;
  zweigniederlassungRegisternummer?: string;
}

/** Geschäftsführer aus dem Feld der Firmendaten: ein Name je Zeile, Leerzeilen zählen nicht */
export function managingDirectorList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

/**
 * Nennt der Firmenname die Rechtsform? Eine GmbH muss „Gesellschaft mit beschränkter Haftung“ oder eine verständliche
 * Abkürzung führen (§ 4 GmbHG), eine UG „Unternehmergesellschaft (haftungsbeschränkt)“ oder „UG (haftungsbeschränkt)“
 * (§ 5a Abs. 1 GmbHG). OHG und KG: § 19 Abs. 1 HGB, ohne haftende natürliche Person mit Haftungszusatz (Abs. 2); PartG: § 2
 * Abs. 1, § 8 Abs. 4 Satz 3 PartGG; eG: § 3 GenG.
 */
const KG = /(?:^|[\s.])kg(?![\p{L}\d])|kommanditgesellschaft/iu;

export function nameShowsLegalForm(name: string, rechtsform: Rechtsform): boolean {
  if (rechtsform === "ek") return /(?:^|\s)(?:e\s*\.\s*k(?:fm|fr)?\s*\.|eingetragener\s+kaufmann|eingetragene\s+kauffrau)(?:\s|$)/i.test(name);
  if (rechtsform === "gmbh") return /gmbh|gesellschaft mit beschränkter haftung/i.test(name);
  if (rechtsform === "ug") return /(ug|unternehmergesellschaft)\s*\(haftungsbeschränkt\)/i.test(name);
  if (rechtsform === "ohg") return /(?:^|\s)ohg(?![\p{L}\d])|offene handelsgesellschaft/iu.test(name);
  if (rechtsform === "kg") return KG.test(name);
  if (rechtsform === "gmbh_co_kg") return KG.test(name) && /mbh|haftungsbeschränkt|beschränkter haftung/i.test(name);
  if (rechtsform === "partg") return /(?:und|u\.|&|\+)\s*partner|partnerschaft|(?:^|\s)partg?(?![\p{L}\d])/iu.test(name);
  if (rechtsform === "ltd") return /(?:^|\s)(?:ltd|limited)(?![\p{L}\d])/iu.test(name);
  if (rechtsform === "eg") return /(?:^|\s)e\.?\s?G\.?(?![\p{L}\d])|eingetragene Genossenschaft/iu.test(name);
  return true;
}

/**
 * Familienname und mindestens ein ausgeschriebener Vorname: vor dem letzten Wort ein Wort ohne Abkürzungspunkt mit
 * mindestens zwei Buchstaben. „Dr. Erika Muster“ genügt, „E. Muster“ und „Muster“ nicht.
 */
export function hasWrittenOutFirstName(name: string): boolean {
  const words = name.trim().split(/\s+/);
  return words.slice(0, -1).some((word) => !word.endsWith(".") && /\p{L}{2,}/u.test(word));
}

/** „GmbH i. Gr.“ bis zur Eintragung: Die Gesellschaft besteht noch nicht als solche (§ 11 Abs. 1 GmbHG) */
const inGruendung = (source: LegalInfoSource) => isGmbhOderUg(source.rechtsform) && source.inGruendung === true;
const ZUSATZ_GRUENDUNG = /i\.?\s?gr?\.?(?:\s|$)|in gründung/i;

const KURZFORM: Partial<Record<Rechtsform, string>> = { ek: "e.K.", eg: "eG", partg: "Partnerschaft", ltd: "Limited" };

/** Rechtsform, die der Firmenname nicht nennt; undefined, wenn er sie nennt */
function fehlendeRechtsform(source: LegalInfoSource): string | undefined {
  const nennt = nameShowsLegalForm(source.name, source.rechtsform);
  const form = KURZFORM[source.rechtsform] ?? RECHTSFORMEN[source.rechtsform];
  if (inGruendung(source)) return nennt && ZUSATZ_GRUENDUNG.test(source.name) ? undefined : `${form} i. Gr.`;
  return nennt ? undefined : form;
}

/** Pflichtangaben aus den Firmendaten; undefined, wo das Gesetz keine verlangt (Einzelunternehmen, GbR) */
export function legalInfo(source: LegalInfoSource): LegalInfo | undefined {
  const pflicht = PFLICHTANGABEN[source.rechtsform];
  if (!pflicht) return undefined;
  const chair = source.aufsichtsratVorsitz.trim();
  const legalForm = fehlendeRechtsform(source);
  const ek = source.rechtsform === "ek";
  return {
    ...(ek ? { soleTrader: true } : {}),
    ...(!ek && !pflicht.leitung ? { registerOnly: true } : {}),
    ...(pflicht.leitung === "vorstand" ? { board: true } : {}),
    ...(legalForm ? { legalForm } : {}),
    // Leerer Sitz heißt in den Firmendaten: Ort der Anschrift. Der einer Limited liegt im Gründungsstaat, der Ort hier ist die Zweigniederlassung
    seat: source.sitz.trim() || (pflicht.zweigniederlassung ? "" : source.ort.trim()),
    registerCourt: source.registergericht.trim(),
    registerNumber: source.registernummer.trim(),
    managingDirectors: pflicht.leitung ? managingDirectorList(source.geschaeftsfuehrer) : [],
    ...(pflicht.leitung && chair ? { supervisoryBoardChair: chair } : {}),
    ...(pflicht.komplementaerin
      ? {
          generalPartner: {
            name: source.komplementaerin?.trim() ?? "",
            seat: source.komplementaerinSitz?.trim() || source.sitz.trim() || source.ort.trim(),
            registerCourt: source.komplementaerinRegistergericht?.trim() ?? "",
            registerNumber: source.komplementaerinRegisternummer?.trim() ?? "",
          },
        }
      : {}),
    ...(pflicht.zweigniederlassung
      ? {
          branch: {
            seat: source.zweigniederlassung?.trim() || source.ort.trim(),
            registerCourt: source.zweigniederlassungRegistergericht?.trim() ?? "",
            registerNumber: source.zweigniederlassungRegisternummer?.trim() ?? "",
          },
        }
      : {}),
  };
}

/** Zweigniederlassung in einem Text: „Bremen, Amtsgericht Bremen, HRB 12345“ */
export const branchText = (info: LegalInfo | undefined): string =>
  info?.branch ? [info.branch.seat, info.branch.registerCourt, info.branch.registerNumber].filter(Boolean).join(", ") : "";

/** Firma und Register der Komplementärin in einem Text: „Muster Verwaltungs GmbH, Bremen, Amtsgericht Bremen, HRB 12345“ */
export const generalPartnerText = (info: LegalInfo | undefined): string =>
  info?.generalPartner
    ? [info.generalPartner.name, info.generalPartner.seat, info.generalPartner.registerCourt, info.generalPartner.registerNumber].filter(Boolean).join(", ")
    : "";

/** Was an Pflichtangaben fehlt; leer bei vollständigen Angaben und wo es keine gibt */
export function legalInfoGaps(source: LegalInfoSource): string[] {
  const info = legalInfo(source);
  if (!info) return [];
  const gaps: string[] = [];
  if (!info.seat) gaps.push(info.soleTrader ? "Ort der Handelsniederlassung fehlt" : "Sitz fehlt");
  if (info.soleTrader && !nameShowsLegalForm(source.name, source.rechtsform)) gaps.push("Rechtsformzusatz in der Firma fehlt (e.K., e.Kfm. oder e.Kfr.)");
  const partner = info.generalPartner;
  if (!info.registerCourt) gaps.push(info.branch ? "Register im Gründungsstaat fehlt" : "Registergericht fehlt");
  // Vor der Eintragung gibt es noch keine Nummer
  if (!info.registerNumber && !inGruendung(source)) gaps.push("Registernummer fehlt");
  if (info.branch && !(info.branch.registerCourt && info.branch.registerNumber)) gaps.push("Register der Zweigniederlassung fehlt");
  if (partner && !partner.name) gaps.push("Firma der Komplementärin fehlt");
  if (partner && !(partner.registerCourt && partner.registerNumber)) gaps.push("Register der Komplementärin fehlt");
  if (!info.soleTrader && !info.registerOnly && info.managingDirectors.length === 0) gaps.push(info.board ? "Vorstand fehlt" : "Geschäftsführer fehlt");
  for (const name of [...info.managingDirectors, ...(info.supervisoryBoardChair ? [info.supervisoryBoardChair] : [])]) {
    if (!hasWrittenOutFirstName(name)) gaps.push(`„${name}“: Familienname und ausgeschriebener Vorname`);
  }
  return gaps;
}
