import { addDays, berlinInstant, datumDeutsch, germanDay } from "@haben/core";
import { z } from "zod";
import { GUELTIG_TAGE, type GueltigTage, spaetestesEnde } from "../../../lib/token-gueltigkeit.ts";
import { UserError } from "../../errors.ts";

/** Eine feste Dauer oder der letzte Tag, höchstens 24 Monate */
export const laufzeitFelder = {
  days: z.union(GUELTIG_TAGE.map((tage) => z.literal(tage)) as [z.ZodLiteral<GueltigTage>, ...z.ZodLiteral<GueltigTage>[]]).optional(),
  until: z.iso.date().optional(),
};
export interface Laufzeit {
  days?: GueltigTage | undefined;
  until?: string | undefined;
}

/** Ende der Gültigkeit; ein Datum gilt bis Mitternacht dieses Tages in Deutschland */
export function endeAus({ days, until }: Laufzeit, now: Date): Date {
  if (days !== undefined && until === undefined) return new Date(now.getTime() + days * 86_400_000);
  const heute = germanDay(now);
  if (days !== undefined || until === undefined) throw new UserError("Bitte eine Dauer oder ein Datum wählen.");
  const ende = berlinInstant(addDays(until, 1), 0);
  if (!ende || until <= heute || until > spaetestesEnde(heute))
    throw new UserError(`Das Token kann bis zu einem Tag nach heute und höchstens bis ${datumDeutsch(spaetestesEnde(heute))} gelten.`);
  return ende;
}
