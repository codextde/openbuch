import { LAUFEND } from "../i18n-laufend.ts";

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
  },
};
