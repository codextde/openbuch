import { bilanziert, type Rechtsform } from "@haben/core";
import { z } from "zod";

const text = (max: number) => z.string().trim().max(max).optional();

/** Vor der Eintragung ins Handelsregister, Tag der Eintragung, Komplementärin der GmbH & Co. KG und Zweigniederlassung einer Limited; fehlt = unverändert */
export const registerangaben = {
  inGruendung: z.boolean().optional(),
  eingetragenAm: z.iso.date().nullable().optional(),
  komplementaerin: text(200),
  komplementaerinSitz: text(100),
  komplementaerinRegistergericht: text(100),
  komplementaerinRegisternummer: text(40),
  zweigniederlassung: text(100),
  zweigniederlassungRegistergericht: text(100),
  zweigniederlassungRegisternummer: text(40),
};

/** Ein abweichendes Wirtschaftsjahr setzt die Eintragung im Register voraus (§ 4a Abs. 1 Satz 2 Nr. 2 EStG) */
export const wirtschaftsjahrPasst = [
  (c: { wirtschaftsjahrBeginn?: number | undefined; rechtsform: Rechtsform }) => (c.wirtschaftsjahrBeginn ?? 1) === 1 || bilanziert(c.rechtsform),
  { message: "Ein abweichendes Wirtschaftsjahr gibt es nur für im Register eingetragene Gesellschaften mit Bilanz", path: ["wirtschaftsjahrBeginn"] },
] as const satisfies [(c: never) => boolean, { message: string; path: string[] }];
