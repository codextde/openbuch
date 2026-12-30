import { type Belegbedingung, geltendeBedingung, type PriceMode, type SkontoStufe } from "@haben/core";

/*
 * Vorgaben für einen neuen Beleg: Zahlungsbedingung, netto oder brutto und die QR-Codes, vom Kunden oder aus den Firmendaten.
 * Ohne React und ohne Server; der Server rechnet beim Speichern ohne Angabe dasselbe (rechnungen/belegangaben.ts).
 */

export interface Belegangaben {
  paymentTerm: Belegbedingung | null;
  noGiroCode: boolean;
  noPaymentLink: boolean;
  title: string | null;
  dateKind: "lieferung" | "rechnungsdatum" | null;
  /** Sicherheitseinbehalt (einbehalt.ts); nur auf Rechnungen */
  retentionPercent: number | null;
  retentionAmount: number | null;
  retentionDue: string | null;
  /** Freistellungsbescheinigung nach § 48b EStG nennen und beilegen; nur auf Rechnungen */
  exemptionNote: boolean;
  /** Grund einer Korrektur, auf Wunsch auf dem Beleg, und welche Rechnungen sie betrifft, wenn keine in den Büchern steht */
  reason: string | null;
  reasonPrinted: boolean;
  concerns: { number: string; issueDate: string }[] | null;
}

export const OHNE_KORREKTUR = { reason: null, reasonPrinted: false, concerns: null } satisfies Partial<Belegangaben>;

/** An einer wiederkehrenden Rechnung: Was hier nicht gesetzt ist, gilt bei jedem Lauf wie beim Kunden */
export type Vorlagenangaben = Omit<
  Belegangaben,
  "dateKind" | "retentionPercent" | "retentionAmount" | "retentionDue" | "exemptionNote" | keyof typeof OHNE_KORREKTUR
>;
export const VORLAGE_WIE_KUNDE: Vorlagenangaben = { paymentTerm: null, noGiroCode: false, noPaymentLink: false, title: null };

export interface Kundenvorgabe {
  paymentTermId: string | null;
  priceMode: PriceMode | null;
  noGiroCode: boolean;
  noPaymentLink: boolean;
}

export interface Belegvorgaben {
  /** Zur Auswahl; archivierte fehlen */
  bedingungen: (Belegbedingung & { isDefault: boolean })[];
  /** Nur Kunden, die etwas anderes als die Firma haben */
  kunden: Record<string, Kundenvorgabe>;
  priceMode: PriceMode;
  /** Die Firma hat einen Zahlungslink */
  zahlungslink: boolean;
  /** Zeiträume der hinterlegten Freistellungsbescheinigungen und ob neue Rechnungen die heutige nennen */
  freistellungen: { validFrom: string; validTo: string }[];
  freistellungVorausgewaehlt: boolean;
}

export const OHNE_VORGABEN: Belegvorgaben = {
  bedingungen: [],
  kunden: {},
  priceMode: "netto",
  zahlungslink: false,
  freistellungen: [],
  freistellungVorausgewaehlt: false,
};

type KundeMitZiel = { paymentTermDays?: number | null; skonto?: readonly SkontoStufe[] | null } | null | undefined;

export const ohneStandard = ({ isDefault: _standard, ...bedingung }: Belegvorgaben["bedingungen"][number]): Belegbedingung => bedingung;

/** Die des Kunden, sonst der Standard, aber nur, wenn der Kunde weder ein eigenes Zahlungsziel noch eigenes Skonto hat */
function bedingungFuer({ bedingungen, kunden }: Belegvorgaben, contactId: string, kunde: KundeMitZiel): Belegbedingung | null {
  const id = kunden[contactId]?.paymentTermId;
  if (!id && (kunde?.paymentTermDays != null || kunde?.skonto != null)) return null;
  const bedingung = bedingungen.find((b) => (id ? b.id === id : b.isDefault));
  return bedingung ? ohneStandard(bedingung) : null;
}

export function angabenFuerKunden(vorgaben: Belegvorgaben, contactId: string, kunde: KundeMitZiel): Belegangaben {
  const { noGiroCode = false, noPaymentLink = false } = vorgaben.kunden[contactId] ?? {};
  return {
    paymentTerm: bedingungFuer(vorgaben, contactId, kunde),
    noGiroCode,
    noPaymentLink,
    title: null,
    dateKind: null,
    retentionPercent: null,
    retentionAmount: null,
    retentionDue: null,
    exemptionNote: vorgaben.freistellungVorausgewaehlt,
    ...OHNE_KORREKTUR,
  };
}

const gleich = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Kunde gewechselt: Was noch der Vorgabe des bisherigen entspricht, folgt dem neuen; selbst Gewähltes bleibt */
export function angabenNachKundenwechsel(angaben: Belegangaben, bisher: Belegangaben, neu: Belegangaben): Belegangaben {
  const folge = <K extends keyof Belegangaben>(feld: K) => (gleich(angaben[feld], bisher[feld]) ? neu[feld] : angaben[feld]);
  return { ...angaben, paymentTerm: folge("paymentTerm"), noGiroCode: folge("noGiroCode"), noPaymentLink: folge("noPaymentLink") };
}

export const preisartFuer = ({ kunden, priceMode }: Belegvorgaben = OHNE_VORGABEN, contactId: string | null | undefined): PriceMode =>
  (contactId && kunden[contactId]?.priceMode) || priceMode;

/** Am Beleg geltende Bedingung: auf der Rechnung nur, solange Zahlungsziel und Skonto noch ihre sind */
export function bedingungAmBeleg(angaben: Belegangaben, ziel: { paymentTermDays: number; skonto: readonly SkontoStufe[] } | null): Belegbedingung | null {
  return ziel ? geltendeBedingung(angaben.paymentTerm, ziel) : angaben.paymentTerm;
}
