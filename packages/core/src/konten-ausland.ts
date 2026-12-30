/*
 * Erlöse mit Leistungsort im Ausland und die Umsatzsteuer des Ziellands (One-Stop-Shop), Teil von ACCOUNTS (kontenplan.ts).
 * DATEV-Kontenrahmen 2026, Art.-Nr. 11174 (SKR03), S. 10–11 und 25: 1767 Lieferungen, 1728 elektronische Dienstleistungen,
 * 1768 sonstige Leistungen, 1729 „Steuerzahlungen aus im anderen EU-Land steuerpflichtigen Leistungen“ für die Überweisung;
 * Erlöse 8320, 8331 und 8339 ohne deutsche Steuer. SKR04 (Art.-Nr. 11175) entsprechend.
 */

export const ERLOESE_AUSLAND = {
  SKR03: { reverse_charge: "8336", drittland: "8338", eu_sonstige: "8339", oss_ware: "8320", oss_digital: "8331", oss_dienst: "8339" },
  SKR04: { reverse_charge: "4336", drittland: "4338", eu_sonstige: "4339", oss_ware: "4320", oss_digital: "4331", oss_dienst: "4339" },
} as const;

export const OSS_STEUERKONTEN = {
  SKR03: { ustOss: { oss_ware: "1767", oss_digital: "1728", oss_dienst: "1768" }, ossZahlung: "1729" },
  SKR04: { ustOss: { oss_ware: "3817", oss_digital: "3798", oss_dienst: "3818" }, ossZahlung: "3799" },
} as const;
