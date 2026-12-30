import type { Kontenrahmen } from "../posting.ts";

/**
 * Bar über 10.000 € gezahlt (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). DATEV hat dafür 2027 kein eigenes Konto; dieses heißt „Sonstige eingeschränkt
 * abziehbare Betriebsausgaben (nicht abziehbarer Anteil)“ und wird bei GmbH und bilanzierendem Betrieb schon hinzugerechnet
 */
export const BARZAHLUNG_KONTO: Record<Kontenrahmen, string> = { SKR03: "4652", SKR04: "6642" };
