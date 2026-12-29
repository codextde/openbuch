import { type EInvoiceExemption, formatEuro, formatHundredths, KUNDENARTEN, landName, type Personenname, type SkontoStufe, TAX_TREATMENTS } from "@haben/core";
import { FORMAT_LABEL } from "../../../lib/invoice.ts";
import type { Contact } from "./contacts.ts";
import type { Kontaktangaben } from "./kontaktangaben.ts";

/*
 * Felder, die zwei Kontakte beim Zusammenführen verschieden haben können (kontakte-zusammenfuehren.ts). Was zusammen gilt,
 * wählt man zusammen: eine Anschrift nicht halb vom einen und halb vom anderen.
 */

export type Stand = Contact & Pick<Kontaktangaben, "steuernummer" | "gln"> & { person: Personenname | null; markenprofil: string; zahlungskonto: string };

interface Feld {
  label: string;
  spalten: readonly (keyof Stand)[];
  /** Wie es dasteht; leer = nichts angegeben */
  text: (k: Stand) => string;
}

const VERMERK: Record<EInvoiceExemption, string> = { uebergang_2027: "2027 noch ohne E-Rechnung", kleinunternehmer: "Lieferant ist Kleinunternehmer" };
const jaNein = (wert: boolean) => (wert ? "ja" : "nein");
const nummer = (nr: number | null) => (nr === null ? "" : String(nr));

const zeilen = (...teile: (string | null | undefined | false)[]) => teile.filter(Boolean).join(", ");

const skontoText = (stufen: readonly SkontoStufe[]) =>
  stufen.map((s) => `Skonto ${formatHundredths(s.percent).replace(/,00$/, "")} % in ${s.days} Tagen`).join(", ") || "kein Skonto";

const FELDER = {
  name: { label: "Name", spalten: ["name", "person"], text: (k) => k.name },
  kundenart: { label: "Kundenart", spalten: ["kundenart"], text: (k) => (k.kundenart === "ungeklaert" ? "" : KUNDENARTEN[k.kundenart]) },
  anschrift: {
    label: "Anschrift",
    spalten: ["adresszusatz", "strasse", "plz", "ort", "land", "vatTerritory"],
    text: (k) =>
      k.strasse || k.plz || k.ort || k.adresszusatz
        ? zeilen(k.adresszusatz, k.strasse, [k.plz, k.ort].filter(Boolean).join(" "), k.land !== "DE" && landName(k.land), k.vatTerritory)
        : "",
  },
  sammelkontakt: { label: "Sammelkontakt", spalten: ["isSammelkontakt"], text: (k) => jaNein(k.isSammelkontakt) },
  ustId: { label: "USt-IdNr.", spalten: ["ustId"], text: (k) => k.ustId },
  steuernummer: { label: "Steuernummer", spalten: ["steuernummer"], text: (k) => k.steuernummer },
  gln: { label: "GLN", spalten: ["gln"], text: (k) => k.gln },
  leitwegId: { label: "Leitweg-ID", spalten: ["leitwegId"], text: (k) => k.leitwegId },
  lieferantennummer: { label: "Lieferantennummer", spalten: ["lieferantennummer"], text: (k) => k.lieferantennummer ?? "" },
  unsereLieferantennummer: { label: "Unsere Lieferantennummer", spalten: ["unsereLieferantennummer"], text: (k) => k.unsereLieferantennummer },
  bestellung: { label: "Bestellnummer", spalten: ["buyerOrderReference"], text: (k) => k.buyerOrderReference },
  vertrag: { label: "Vertragsnummer", spalten: ["contractReference"], text: (k) => k.contractReference },
  anrede: { label: "Anrede im Text", spalten: ["anrede"], text: (k) => k.anrede },
  zahlung: {
    label: "Zahlungsziel",
    spalten: ["paymentTermDays", "skonto"],
    text: (k) => zeilen(k.paymentTermDays !== null && `${k.paymentTermDays} Tage`, k.skonto && skontoText(k.skonto)),
  },
  steuer: {
    label: "Umsatzsteuer",
    spalten: ["taxTreatment", "taxExemption"],
    text: (k) => (k.taxTreatment ? TAX_TREATMENTS[k.taxTreatment].label : ""),
  },
  format: { label: "Rechnungsformat", spalten: ["defaultFormat"], text: (k) => (k.defaultFormat ? FORMAT_LABEL[k.defaultFormat] : "") },
  sprache: { label: "Sprache", spalten: ["language"], text: (k) => (k.language === "en" ? "Englisch" : "Deutsch") },
  stundensatz: { label: "Stundensatz", spalten: ["hourlyRateCents"], text: (k) => (k.hourlyRateCents === null ? "" : formatEuro(k.hourlyRateCents)) },
  markenprofil: { label: "Markenprofil", spalten: ["letterheadProfileId"], text: (k) => k.markenprofil },
  zahlungskonto: { label: "Zahlungskonto", spalten: ["bankverbindungId"], text: (k) => k.zahlungskonto },
  erinnerungen: { label: "Zahlungserinnerungen vorbereiten", spalten: ["paymentReminders"], text: (k) => jaNein(k.paymentReminders) },
  eRechnung: {
    label: "Vermerk zur E-Rechnung",
    spalten: ["eInvoiceExemption"],
    text: (k) => (k.eInvoiceExemption ? VERMERK[k.eInvoiceExemption] : ""),
  },
  debitor: { label: "DATEV-Debitor", spalten: ["debitorNr"], text: (k) => nummer(k.debitorNr) },
  kreditor: { label: "DATEV-Kreditor", spalten: ["kreditorNr"], text: (k) => nummer(k.kreditorNr) },
} satisfies Record<string, Feld>;

export type VergleichsFeld = keyof typeof FELDER;
export const VERGLEICHS_FELDER = Object.keys(FELDER) as [VergleichsFeld, ...VergleichsFeld[]];
export const VERGLICHENE_SPALTEN: (keyof Stand)[] = Object.values(FELDER).flatMap(({ spalten }) => [...spalten]);

export interface VergleichsZeile {
  feld: VergleichsFeld;
  label: string;
  a: string;
  b: string;
}

/** Nur, was sich unterscheidet; `fest` lässt sich nicht wählen (schon exportierte Personenkonten) */
export const vergleich = (a: Stand, b: Stand, fest: ReadonlySet<VergleichsFeld>): VergleichsZeile[] =>
  VERGLEICHS_FELDER.filter((feld) => !fest.has(feld)).flatMap((feld) => {
    const { label, text } = FELDER[feld];
    const zeile = { feld, label, a: text(a), b: text(b) };
    return zeile.a === zeile.b ? [] : [zeile];
  });

/** Werte des bleibenden Kontakts: die gewählten vom anderen; ohne Wahl füllt der andere nur, was beim bleibenden fehlt */
export function uebernommeneWerte(
  ziel: Stand,
  quelle: Stand,
  vonQuelle: readonly VergleichsFeld[] | undefined,
  fest: ReadonlySet<VergleichsFeld>,
): Partial<Stand> {
  const felder = VERGLEICHS_FELDER.filter((feld) => !fest.has(feld)).filter((feld) =>
    vonQuelle ? vonQuelle.includes(feld) : !FELDER[feld].text(ziel) && FELDER[feld].text(quelle),
  );
  return Object.fromEntries(felder.flatMap((feld) => FELDER[feld].spalten.map((spalte) => [spalte, quelle[spalte]])));
}
