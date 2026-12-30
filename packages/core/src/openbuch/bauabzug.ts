import type { Cents } from "../money.ts";

/** Vom Kunden einbehaltene Bauabzugsteuer (§ 48 EStG), DATEV-Kontenrahmen: „Forderungen an das Finanzamt aus abgeführtem Bauabzugsbetrag“ */
export const BAUABZUG_KONTO = { SKR03: "1543", SKR04: "1456" } as const;

/** 15 % der Gegenleistung samt der Umsatzsteuer, die bei § 13b der Kunde schuldet (§ 48 Abs. 3 EStG, BMF-Schreiben vom 27.12.2002, Rz. 81) */
export const bauabzugBetrag = (gegenleistung: Cents, schuldetKunde: boolean): Cents => Math.round((gegenleistung * (schuldetKunde ? 1.19 : 1) * 15) / 100);
