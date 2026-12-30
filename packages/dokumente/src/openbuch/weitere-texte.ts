import type { STORNOGRUENDE } from "@haben/core";
import { LAUFEND } from "../i18n-laufend.ts";

/** Übliche Gründe auf einem englischen Beleg; ein eigener Text bleibt, wie er ist */
const REASONS_EN: Record<string, string> = {
  "Falscher Betrag": "Incorrect amount",
  "Falscher Kunde": "Incorrect recipient",
  "Doppelt gestellt": "Issued twice",
  "Leistung nicht erbracht": "Service not provided",
  "Auftrag zurückgezogen": "Order withdrawn",
  "Falsche Menge": "Incorrect quantity",
  Nachlass: "Price reduction",
  Jahresbonus: "Annual bonus",
  "Ware zurückgenommen": "Goods returned",
} satisfies Record<(typeof STORNOGRUENDE)["rechnung" | "korrektur"][number], string>;

/** Texte für i18n.ts: laufende Positionen, Abschläge aus der Auftragsbestätigung, Sicherheitseinbehalt und Freistellungsbescheinigung */
export const WEITERE_TEXTE = {
  de: {
    recurring: LAUFEND.de,
    planAbschlagBestaetigung: (n: number, label: string, share: string | null, confirmation: string, date: string) =>
      `${n}. ${label}${share ? ` ${share}` : ""} gemäß Auftragsbestätigung ${confirmation} vom ${date}`,
    retention: {
      title: (percent: string | null, date: string) => `Sicherheitseinbehalt${percent ? ` ${percent}` : ""}, fällig am ${date}`,
      amount: "Einbehalt",
      payNow: "Jetzt zu zahlen",
      sentence: (date: string, payNow: string, amount: string, due: string) =>
        `Davon sind bis zum ${date} ${payNow} zu zahlen; der Sicherheitseinbehalt von ${amount} ist am ${due} fällig.`,
    },
    /** Hinweis auf § 48b EStG; die Bescheinigung liegt der Rechnung als Anhang bei */
    exemptionCertificate: (number: string, office: string, from: string, to: string) =>
      `Freistellungsbescheinigung nach § 48b EStG liegt bei: Nummer ${number}, ausgestellt vom ${office}, gültig vom ${from} bis zum ${to}. Ein Steuerabzug bei Bauleistungen entfällt.`,
    /** Bezug einer Korrektur ohne Rechnung in den Büchern */
    concerns: (list: { number: string; date: string }[]) =>
      `${list.length === 1 ? "zur Rechnung" : "zu den Rechnungen"} ${list.map(({ number, date }) => `${number} vom ${date}`).join(", ")}`,
    correctionReason: (reason: string) => `Grund: ${reason}`,
  },
  en: {
    recurring: LAUFEND.en,
    planAbschlagBestaetigung: (n: number, label: string, share: string | null, confirmation: string, date: string) =>
      `${n}. ${label}${share ? ` ${share}` : ""} as per order confirmation ${confirmation} of ${date}`,
    retention: {
      title: (percent: string | null, date: string) => `Security retention${percent ? ` ${percent}` : ""}, due on ${date}`,
      amount: "Retention",
      payNow: "Payable now",
      sentence: (date: string, payNow: string, amount: string, due: string) =>
        `Of this, ${payNow} is payable by ${date}; the security retention of ${amount} falls due on ${due}.`,
    },
    exemptionCertificate: (number: string, office: string, from: string, to: string) =>
      `Exemption certificate under section 48b of the German Income Tax Act enclosed: number ${number}, issued by ${office}, valid from ${from} to ${to}. No tax is to be withheld for construction services.`,
    concerns: (list: { number: string; date: string }[]) =>
      `relating to ${list.length === 1 ? "invoice" : "invoices"} ${list.map(({ number, date }) => `${number} of ${date}`).join(", ")}`,
    correctionReason: (reason: string) => `Reason: ${REASONS_EN[reason] ?? reason}`,
  },
};
