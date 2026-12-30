/*
 * Umsatzsteuerliche Behandlung von Privatkunden im EU-Ausland mit der Steuer des Ziellands (§ 3a Abs. 5, § 3c Abs. 1 UStG),
 * gemeldet über den One-Stop-Shop, EU-Regelung (§ 18j UStG). Ausgewiesen ja, deutsche Zahllast nein. In der E-Rechnung
 * Kategorie S mit dem Satz des Ziellands. Es gelten die deutschen Rechnungsregeln (§ 14 Abs. 7 Satz 3 UStG).
 */
const MIT_STEUER_DES_ZIELLANDS = { category: null, reasonCode: null, note: null, showsVat: true, vatPayable: false, rates: [] } as const;

export const OSS_BEHANDLUNGEN = {
  oss_ware: {
    label: "Ware an Privatkunden mit Steuer des Ziellands",
    kurz: "EU: Ware an Privatkunden mit Steuer des Ziellands",
    ...MIT_STEUER_DES_ZIELLANDS,
  },
  oss_digital: {
    label: "Digitale Leistung mit Steuer des Ziellands",
    kurz: "EU: Digitale Leistung mit Steuer des Ziellands",
    ...MIT_STEUER_DES_ZIELLANDS,
  },
  oss_dienst: {
    label: "Andere Leistung an Privatkunden mit Steuer des Ziellands",
    kurz: "EU: Andere Leistung an Privatkunden mit Steuer des Ziellands",
    ...MIT_STEUER_DES_ZIELLANDS,
  },
} as const;

export type OssBehandlung = keyof typeof OSS_BEHANDLUNGEN;

export const OSS_BEHANDLUNG_KEYS = Object.keys(OSS_BEHANDLUNGEN) as [OssBehandlung, ...OssBehandlung[]];

export const istOss = (treatment: string): treatment is OssBehandlung => Object.hasOwn(OSS_BEHANDLUNGEN, treatment);
