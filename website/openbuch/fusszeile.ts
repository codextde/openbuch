import type { Footer } from "@speicherstadt/docs";

/** Die Nennung von Haben mit Link verlangt NOTICE (AGPL § 7b), den Link auf den Quellcode AGPL § 13 */
export const fusszeile: Footer = {
  claim: "Diese Hilfe gehört zu deiner Installation und passt zu ihrer Version. Sie funktioniert auch ohne Internet.",
  columns: [],
  legal: {
    text: "Lizenz AGPL-3.0",
    links: [
      { label: "Basiert auf Haben by Tristan Teufel", href: "https://github.com/Speicherstadt/haben" },
      { label: "Quellcode von OpenBuch", href: "https://github.com/codextde/openbuch" },
    ],
    note: "Keine Steuerberatung. ELSTER und ERiC sind Angebote der Finanzverwaltung; dieses Projekt steht in keiner Verbindung zu ihr. Lexware Office (Lexoffice), sevDesk, FastBill, MOCO, BuchhaltungsButler, Accountable, Papierkram, WISO und DATEV sind Marken ihrer Inhaber; OpenBuch steht mit diesen Unternehmen nicht in Verbindung und wird von ihnen weder unterstützt noch geprüft.",
  },
};
