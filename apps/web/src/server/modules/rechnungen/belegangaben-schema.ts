import { belegbedingungSchema } from "@haben/core";
import { z } from "zod";
import { titelProblem } from "../../../lib/belegtitel.ts";

/* Eingabe der Angaben aus belegangaben.ts. Eigene Datei ohne Datenbank, damit die Schemas der Entwürfe sie beim Laden nutzen können. */

/** Leer = der übliche Titel */
const titel = z.string().trim().max(60, "Der Titel hat höchstens 60 Zeichen").nullable();

const datumsart = z.enum(["lieferung", "rechnungsdatum"]).nullable();

const mitTitelpruefung = (art: "rechnung" | "angebot") => (wert: string | null, ctx: z.RefinementCtx) => {
  const problem = titelProblem(art, wert);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
};

export const rechnungsangabenSchema = z
  .object({
    paymentTerm: z.nullable(belegbedingungSchema),
    noGiroCode: z.boolean(),
    noPaymentLink: z.boolean(),
    title: titel.superRefine(mitTitelpruefung("rechnung")),
    dateKind: datumsart,
  })
  .partial();

/** Vorschau beim Tippen: Ob der Titel zur Belegart passt, sagt das Feld und prüft das Speichern */
export const vorschauangabenSchema = rechnungsangabenSchema.extend({ title: titel.optional() });

/** Eine wiederkehrende Rechnung hat ihr Datum aus dem Leistungszeitraum der Vorlage */
export const vorlagenangabenSchema = rechnungsangabenSchema.omit({ dateKind: true });

export const angebotsangabenSchema = z
  .object({
    paymentTerm: z.nullable(belegbedingungSchema),
    title: titel.superRefine(mitTitelpruefung("angebot")),
    dateKind: datumsart,
  })
  .partial();
