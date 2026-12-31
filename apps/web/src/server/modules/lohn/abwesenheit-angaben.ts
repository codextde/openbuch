import { type AbwesenheitAngaben, type AbwesenheitsartKey, datumText, inCents } from "@haben/core";
import { z } from "zod";
import { LohnError } from "./employees.ts";

/* Angaben, die nur zu einzelnen Arten der Abwesenheit gehören (docs/lohn-abwesenheiten.md) */

const tag = z.iso.date().optional();
const netto = inCents(z.number().int().min(0).max(1_000_00)).optional();

export const angabenSchema = z
  .object({
    termin: tag,
    geburt: tag,
    verlaengert: z.boolean().optional(),
    fehlgeburt: z.union([z.literal(13), z.literal(17), z.literal(20)]).optional(),
    nettoJeTag: netto,
    weiteresNettoJeTag: netto,
    verbot: z.enum(["aerztlich", "betrieblich"]).optional(),
    teilweise: z.boolean().optional(),
    ursache: z.enum(["arbeitsunfall", "dritte"]).optional(),
    kind: z.string().trim().max(100).optional(),
    phasen: z
      .array(z.object({ von: z.iso.date("Der Beginn der Teilzeit fehlt."), bis: z.iso.date().nullable() }))
      .max(10)
      .optional(),
  })
  .default({}) satisfies z.ZodType<AbwesenheitAngaben, unknown>;

const JE_ART: Partial<Record<AbwesenheitsartKey, readonly (keyof AbwesenheitAngaben)[]>> = {
  krank: ["ursache"],
  kind_krank: ["kind"],
  mutterschutz: ["termin", "geburt", "verlaengert", "fehlgeburt", "nettoJeTag", "weiteresNettoJeTag"],
  beschaeftigungsverbot: ["verbot", "teilweise", "termin"],
  elternzeit: ["phasen"],
};

/** Nur was zur Art gehört und einen Wert hat */
export function angabenDerArt(art: AbwesenheitsartKey, angaben: AbwesenheitAngaben): AbwesenheitAngaben {
  const felder = JE_ART[art] ?? [];
  const leer = (wert: unknown) => wert === undefined || wert === false || wert === "" || (Array.isArray(wert) && wert.length === 0);
  return Object.fromEntries(Object.entries(angaben).filter(([key, wert]) => (felder as readonly string[]).includes(key) && !leer(wert)));
}

/** Teilzeit in der Elternzeit liegt darin und überschneidet sich nicht */
export function pruefePhasen(a: { von: string; bis: string | null; angaben: AbwesenheitAngaben }): void {
  const phasen = (a.angaben.phasen ?? []).toSorted((x, y) => x.von.localeCompare(y.von));
  phasen.forEach((p, i) => {
    if (p.bis !== null && p.bis < p.von) throw new LohnError(`Die Teilzeit ab ${datumText(p.von)} endet vor ihrem Beginn.`);
    if (p.von < a.von || (a.bis !== null && (p.von > a.bis || (p.bis ?? a.bis) > a.bis))) {
      throw new LohnError(`Die Teilzeit ab ${datumText(p.von)} liegt nicht ganz in der Elternzeit.`);
    }
    const naechste = phasen[i + 1];
    if (naechste && (p.bis === null || naechste.von <= p.bis))
      throw new LohnError(`Die Teilzeit ab ${datumText(naechste.von)} beginnt vor dem Ende der vorigen.`);
  });
}
