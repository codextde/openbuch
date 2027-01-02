/*
 * Dateien und Felder des Exports nach DSFinV-K 2.4, aus der amtlichen index.xml des BZSt und in ihrer Reihenfolge.
 * dsfinvk.test.ts vergleicht beides.
 */

type Feldart = { text: number } | { stellen: number };

/** Name, Beschreibung und die Länge eines Textes oder die Nachkommastellen einer Zahl */
export type DsfinvkFeld = readonly [name: string, beschreibung: string, art: Feldart];

/** Stehen in jeder Datei vorn: Kasse, Zeitpunkt und Nummer des Abschlusses */
const ABSCHLUSS = [
  ["Z_KASSE_ID", "ID der (Abschluss-) Kasse", { text: 50 }],
  ["Z_ERSTELLUNG", "Zeitpunkt des Kassenabschlusses", { text: 30 }],
  ["Z_NR", "Nr. des Kassenabschlusses", { stellen: 0 }],
] as const;

/** Dateiname (ohne .csv) → Name der Tabelle und ihre Felder */
export const DSFINVK_TABELLEN = {
  cashpointclosing: {
    name: "Stamm_Abschluss",
    felder: [
      ...ABSCHLUSS,
      ["Z_BUCHUNGSTAG", "Vom Erstellungsdatum abweichender Verbuchungstag", { text: 25 }],
      ["TAXONOMIE_VERSION", "Version der DFKA-Taxonomie-Kasse", { text: 10 }],
      ["Z_START_ID", "Erste BON_ID im Abschluss", { text: 40 }],
      ["Z_ENDE_ID", "Letzte BON_ID im Abschluss", { text: 40 }],
      ["NAME", "Name des Unternehmens", { text: 60 }],
      ["STRASSE", "Straße", { text: 60 }],
      ["PLZ", "Postleitzahl", { text: 10 }],
      ["ORT", "Ort", { text: 62 }],
      ["LAND", "Land", { text: 3 }],
      ["STNR", "Steuernummer des Unternehmens", { text: 20 }],
      ["USTID", "USTID", { text: 15 }],
      ["Z_SE_ZAHLUNGEN", "Summe aller Zahlungen", { stellen: 2 }],
      ["Z_SE_BARZAHLUNGEN", "Summe aller Barzahlungen", { stellen: 2 }],
    ],
  },
  location: {
    name: "Stamm_Orte",
    felder: [
      ...ABSCHLUSS,
      ["LOC_NAME", "Name des Standortes", { text: 60 }],
      ["LOC_STRASSE", "Straße", { text: 60 }],
      ["LOC_PLZ", "Postleitzahl", { text: 10 }],
      ["LOC_ORT", "Ort", { text: 62 }],
      ["LOC_LAND", "Land", { text: 3 }],
      ["LOC_USTID", "USTID", { text: 15 }],
    ],
  },
  cashregister: {
    name: "Stamm_Kassen",
    felder: [
      ...ABSCHLUSS,
      ["KASSE_BRAND", "Marke der Kasse", { text: 50 }],
      ["KASSE_MODELL", "Modellbezeichnung", { text: 50 }],
      ["KASSE_SERIENNR", "Seriennummer der Kasse", { text: 70 }],
      ["KASSE_SW_BRAND", "Markenbezeichnung der Software", { text: 50 }],
      ["KASSE_SW_VERSION", "Version der Software", { text: 50 }],
      ["KASSE_BASISWAEH_CODE", "Basiswährung der Kasse", { text: 3 }],
      ["KEINE_UST_ZUORDNUNG", "UmsatzsteuerNichtErmittelbar (bei späterem Zahlungseingang)", { text: 1 }],
    ],
  },
  slaves: {
    name: "Stamm_Terminals",
    felder: [
      ...ABSCHLUSS,
      ["TERMINAL_ID", "ID des Terminals", { text: 50 }],
      ["TERMINAL_BRAND", "Marke der Terminals", { text: 50 }],
      ["TERMINAL_MODELL", "Modellbezeichnung des Terminals", { text: 50 }],
      ["TERMINAL_SERIENNR", "Seriennummer des Terminals", { text: 70 }],
      ["TERMINAL_SW_BRAND", "Markenbezeichnung der Software", { text: 50 }],
      ["TERMINAL_SW_VERSION", "Version der Software", { text: 50 }],
    ],
  },
  pa: {
    name: "Stamm_Agenturen",
    felder: [
      ...ABSCHLUSS,
      ["AGENTUR_ID", "ID der Agentur", { stellen: 0 }],
      ["AGENTUR_NAME", "Name des Auftraggebers", { text: 60 }],
      ["AGENTUR_STRASSE", "Straße", { text: 60 }],
      ["AGENTUR_PLZ", "Postleitzahl", { text: 10 }],
      ["AGENTUR_ORT", "Ort", { text: 62 }],
      ["AGENTUR_LAND", "Land", { text: 3 }],
      ["AGENTUR_STNR", "Steuernummer des Auftraggebers", { text: 20 }],
      ["AGENTUR_USTID", "USTID des Auftraggebers", { text: 15 }],
    ],
  },
  tse: {
    name: "Stamm_TSE",
    felder: [
      ...ABSCHLUSS,
      ["TSE_ID", "ID der TSE - wird nur zur Referenzierung innerhalb eines Kassenabschlusses verwendet", { stellen: 0 }],
      [
        "TSE_SERIAL",
        "Seriennummer der TSE (Entspricht laut TR-03153 Abschnitt 7.5. dem Hashwert des im Zertifikat enthaltenen Schlüssels in Octet-String-Darstellung)",
        { text: 68 },
      ],
      ["TSE_SIG_ALGO", "Der von der TSE verwendete Signaturalgo-rithmus", { text: 21 }],
      [
        "TSE_ZEITFORMAT",
        "Das von der TSE verwendete Format für die Log-Time - 'unixTime', 'utcTime' = YYMMDDhhmmZ, 'utcTimeWithSeconds' = YYMMDDhhmmssZ, 'generalizedTime' = YYYYMMDDhhmmssZ, 'generalizedTimeWithMilliseconds' = YYYYMMDDhhmmss.fffZ",
        { text: 31 },
      ],
      ["TSE_PD_ENCODING", "Das Text-Encoding der ProcessData (UTF-8 oder ASCII)", { text: 5 }],
      ["TSE_PUBLIC_KEY", "Öffentlicher Schlüssel - extrahiert aus dem Zertifikat der TSE - in base64-Codierung", { text: 512 }],
      ["TSE_ZERTIFIKAT_I", "Erste 1000 Zeichen des base64-codierten Zertifikats der TSE (in base64-Codierung)", { text: 1000 }],
      ["TSE_ZERTIFIKAT_II", "Ggf. Rest des base64-codierten Zertifikats der TSE (in base64-Codierung)", { text: 1000 }],
    ],
  },
  vat: {
    name: "Stamm_USt",
    felder: [
      ...ABSCHLUSS,
      ["UST_SCHLUESSEL", "ID des Umsatzsteuersatzes", { stellen: 0 }],
      ["UST_SATZ", "Prozentsatz", { stellen: 2 }],
      ["UST_BESCHR", "Beschreibung", { text: 55 }],
    ],
  },
  businesscases: {
    name: "Z_GV_Typ",
    felder: [
      ...ABSCHLUSS,
      ["GV_TYP", "Geschäftsvorfall-Art", { text: 30 }],
      ["GV_NAME", "Name des Geschäftsvorfalls", { text: 40 }],
      ["AGENTUR_ID", "ID der Agentur", { stellen: 0 }],
      ["UST_SCHLUESSEL", "ID des USt-Satzes", { stellen: 0 }],
      ["Z_UMS_BRUTTO", "Bruttoumsatz", { stellen: 5 }],
      ["Z_UMS_NETTO", "Nettoumsatz", { stellen: 5 }],
      ["Z_UST", "Umsatzsteuer", { stellen: 5 }],
    ],
  },
  payment: {
    name: "Z_Zahlart",
    felder: [
      ...ABSCHLUSS,
      ["ZAHLART_TYP", "Typ der Zahlart", { text: 25 }],
      ["ZAHLART_NAME", "Name der Zahlart", { text: 60 }],
      ["Z_ZAHLART_BETRAG", "Betrag", { stellen: 2 }],
    ],
  },
  cash_per_currency: {
    name: "Z_Waehrungen",
    felder: [...ABSCHLUSS, ["ZAHLART_WAEH", "Währung", { text: 3 }], ["ZAHLART_BETRAG_WAEH", "Betrag", { stellen: 2 }]],
  },
  transactions: {
    name: "Bonkopf",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["BON_NR", "Bonnummer", { stellen: 0 }],
      ["BON_TYP", "Bontyp", { text: 30 }],
      ["BON_NAME", "Zusatz-Beschreibung zum Bontyp", { text: 60 }],
      ["TERMINAL_ID", "ID des Erfassungsterminals", { text: 50 }],
      ["BON_STORNO", "Storno-Kennzeichen", { text: 1 }],
      ["BON_START", "Zeitpunkt des Vorgangsstarts", { text: 30 }],
      ["BON_ENDE", "Zeitpunkt der Vorgangsbeendigung", { text: 30 }],
      ["BEDIENER_ID", "Bediener-ID", { text: 50 }],
      ["BEDIENER_NAME", "Bediener-Name", { text: 50 }],
      ["UMS_BRUTTO", "Brutto-Gesamtumsatz", { stellen: 2 }],
      ["KUNDE_NAME", "Name des Leistungsempfängers", { text: 50 }],
      ["KUNDE_ID", "Kundennummer des Leistungsempfängers", { text: 50 }],
      ["KUNDE_TYP", "Art des Leistungsempfängers (z. B. Mitarbeiter)", { text: 50 }],
      ["KUNDE_STRASSE", "Straße und Hausnummer des Leistungsempfängers", { text: 60 }],
      ["KUNDE_PLZ", "PLZ des Leistungsempfängers", { text: 10 }],
      ["KUNDE_ORT", "Ort des Leistungsempfängers", { text: 62 }],
      ["KUNDE_LAND", "Land des Leistungsempfängers", { text: 3 }],
      ["KUNDE_USTID", "UStID des Leistungsempfängers", { text: 15 }],
      ["BON_NOTIZ", "Zusätzliche Informationen zum Bonkopf", { text: 255 }],
    ],
  },
  datapayment: {
    name: "Bonkopf_Zahlarten",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["ZAHLART_TYP", "Typ der Zahlart", { text: 25 }],
      ["ZAHLART_NAME", "Name der Zahlart", { text: 60 }],
      ["ZAHLWAEH_CODE", "Währungscode", { text: 3 }],
      ["ZAHLWAEH_BETRAG", "Betrag in Fremdwährung", { stellen: 2 }],
      ["BASISWAEH_BETRAG", "Betrag in Basiswährung (i.d.R. EUR)", { stellen: 2 }],
    ],
  },
  lines: {
    name: "Bonpos",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["POS_ZEILE", "Zeilennummer", { text: 50 }],
      ["GUTSCHEIN_NR", "Gutschein-Nr.", { text: 50 }],
      ["ARTIKELTEXT", "Artikeltext", { text: 255 }],
      ["POS_TERMINAL_ID", "ID des POS-Terminals", { text: 50 }],
      ["GV_TYP", "Geschäftsvorfall-Art", { text: 30 }],
      ["GV_NAME", "Name des Geschäftsvorfalls", { text: 40 }],
      ["INHAUS", "Verzehr an Ort und Stelle", { text: 1 }],
      ["P_STORNO", "Positionsstorno-Kennzeichnung", { text: 1 }],
      ["AGENTUR_ID", "ID der Agentur", { stellen: 0 }],
      ["ART_NR", "Artikelnummer", { text: 50 }],
      ["GTIN", "GTIN", { text: 50 }],
      ["WARENGR_ID", "Warengruppen-ID", { text: 40 }],
      ["WARENGR", "Bezeichnung Warengruppe", { text: 50 }],
      ["MENGE", "Menge", { stellen: 3 }],
      ["FAKTOR", "Faktor, z. B. Gebindegrößen", { stellen: 3 }],
      ["EINHEIT", "Maßeinheit, z. B. kg, Liter oder Stück", { text: 50 }],
      ["STK_BR", "Preis pro Einheit inkl. USt", { stellen: 5 }],
    ],
  },
  itemamounts: {
    name: "Bonpos_Preisfindung",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["POS_ZEILE", "Zeilennummer", { text: 50 }],
      ["TYP", "Basispreis, Rabatt oder Zuschlag", { text: 20 }],
      ["UST_SCHLUESSEL", "ID des USt-Satzes", { stellen: 0 }],
      ["PF_BRUTTO", "Bruttoumsatz", { stellen: 5 }],
      ["PF_NETTO", "Nettoumsatz", { stellen: 5 }],
      ["PF_UST", "Umsatzsteuer", { stellen: 5 }],
    ],
  },
  subitems: {
    name: "Bonpos_Zusatzinfo",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["POS_ZEILE", "Zeilennummer", { text: 50 }],
      ["ZI_ART_NR", "Artikelnummer", { text: 50 }],
      ["ZI_GTIN", "GTIN", { text: 50 }],
      ["ZI_NAME", "Artikelbezeichnung", { text: 60 }],
      ["ZI_WARENGR_ID", "Warengruppen-ID", { text: 40 }],
      ["ZI_WARENGR", "Bezeichnung Warengruppe", { text: 50 }],
      ["ZI_MENGE", "Menge", { stellen: 3 }],
      ["ZI_FAKTOR", "Faktor, z. B. Gebindegrößen", { stellen: 3 }],
      ["ZI_EINHEIT", "Maßeinheit, z. B. kg, Liter oder Stück", { text: 50 }],
      ["ZI_UST_SCHLUESSEL", "ID USt-Satz des Basispreises", { stellen: 0 }],
      ["ZI_BASISPREIS_BRUTTO", "Basispreis brutto", { stellen: 5 }],
      ["ZI_BASISPREIS_NETTO", "Basispreis netto", { stellen: 5 }],
      ["ZI_BASISPREIS_UST", "Basispreis USt", { stellen: 5 }],
    ],
  },
  transactions_tse: {
    name: "TSE_Transaktionen",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["TSE_ID", "Die Id der für eine Transaktion verwendeten TSE", { stellen: 0 }],
      ["TSE_TANR", "Die Transaktionsnummer der TSE-Transaktion", { stellen: 0 }],
      ["TSE_TA_START", "Die Log-Time der StartTransaction-Operation", { text: 30 }],
      ["TSE_TA_ENDE", "Die Log-Time der FinishTransaction-Operation", { text: 30 }],
      ["TSE_TA_VORGANGSART", "Der processType der FinishTransaction-Operation", { text: 30 }],
      ["TSE_TA_SIGZ", "Der Signaturzähler der FinishTransaction-Operation", { stellen: 0 }],
      ["TSE_TA_SIG", "Die Signatur der FinishTransaction-Operation", { text: 512 }],
      ["TSE_TA_FEHLER", "Beschreibung des TSE-Ausfalls oder Fehlers", { text: 200 }],
      ["TSE_VORGANGSDATEN", "An die zertifizierte technische Sicherheitseinrichtung übergebene Daten des Vorgangs (optional)", { text: 1000 }],
    ],
  },
  transactions_vat: {
    name: "Bonkopf_USt",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["UST_SCHLUESSEL", "ID des USt-Satzes", { stellen: 0 }],
      ["BON_BRUTTO", "Bruttoumsatz", { stellen: 5 }],
      ["BON_NETTO", "Nettoumsatz", { stellen: 5 }],
      ["BON_UST", "Umsatzsteuer", { stellen: 5 }],
    ],
  },
  lines_vat: {
    name: "Bonpos_USt",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["POS_ZEILE", "Zeilennummer", { text: 50 }],
      ["UST_SCHLUESSEL", "ID des USt-Satzes", { stellen: 0 }],
      ["POS_BRUTTO", "Bruttoumsatz", { stellen: 5 }],
      ["POS_NETTO", "Nettoumsatz", { stellen: 5 }],
      ["POS_UST", "Umsatzsteuer", { stellen: 5 }],
    ],
  },
  allocation_groups: {
    name: "Bonkopf_AbrKreis",
    felder: [...ABSCHLUSS, ["BON_ID", "Vorgangs-ID", { text: 40 }], ["ABRECHNUNGSKREIS", "z. B. Tischnummer", { text: 50 }]],
  },
  references: {
    name: "Bon_Referenzen",
    felder: [
      ...ABSCHLUSS,
      ["BON_ID", "Vorgangs-ID", { text: 40 }],
      ["POS_ZEILE", "Zeilennummer des referenzierenden Vorgangs (nicht bei Verweis aus einem Bonkopf heraus)", { text: 50 }],
      ["REF_TYP", "Art der Referenz", { text: 20 }],
      ["REF_NAME", "Beschreibung bei Art “ExterneSonstige”", { text: 40 }],
      ["REF_DATUM", "Datum des Kassenabschlusses", { text: 30 }],
      ["REF_Z_KASSE_ID", "ID der (Abschluss-) Kasse", { text: 50 }],
      ["REF_Z_NR", "Nr. des Kassenabschlusses", { stellen: 0 }],
      ["REF_BON_ID", "Vorgangs-ID", { text: 40 }],
    ],
  },
} as const satisfies Record<string, { name: string; felder: readonly DsfinvkFeld[] }>;

export type DsfinvkDatei = keyof typeof DSFINVK_TABELLEN;
export const DSFINVK_DATEIEN = Object.keys(DSFINVK_TABELLEN) as DsfinvkDatei[];

/** Felder einer Datei mit ihrem Wert: Text, oder eine ganze Zahl in Cent, Hundertstelprozent oder Tausendstel (Mengen) */
type Werte<F extends DsfinvkFeld> = { [A in F as A[0]]?: A[2] extends { text: number } ? string : number };

export type DsfinvkAbschluss = Required<Werte<(typeof ABSCHLUSS)[number]>>;
export type DsfinvkZeile<D extends DsfinvkDatei> = Omit<Werte<(typeof DSFINVK_TABELLEN)[D]["felder"][number]>, keyof DsfinvkAbschluss>;
