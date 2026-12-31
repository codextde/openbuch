import { belegbedingungSchema, inBasisPoints, inCents } from "@haben/core";
import { z } from "zod";
import { titelProblem } from "../../../lib/belegtitel.ts";

/* Eingabe der Angaben aus belegangaben.ts. Eigene Datei ohne Datenbank, damit die Schemas der Entwürfe sie beim Laden nutzen können. */

/** Leer = der übliche Titel */
const titel = z.string().trim().max(60, "Der Titel hat höchstens 60 Zeichen").nullable();

const datumsart = z.enum(["lieferung", "rechnungsdatum"]).nullable();

const mitTitelpruefung = (art: Parameters<typeof titelProblem>[0]) => (wert: string | null, ctx: z.RefinementCtx) => {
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
    /** Sicherheitseinbehalt: Satz oder fester Betrag und der Tag, an dem er fällig wird; ohne Tag keiner */
    retentionPercent: inBasisPoints(z.int().min(1).max(10_000)).nullable(),
    retentionAmount: inCents(z.int().min(0).max(100_000_000_00)).nullable(),
    retentionDue: z.iso.date().nullable(),
    /** Freistellungsbescheinigung nach § 48b EStG nennen und anhängen */
    exemptionNote: z.boolean(),
    /** Grund von Storno oder Korrektur, auf Wunsch auch auf dem Beleg */
    reason: z.string().trim().max(500, "Höchstens 500 Zeichen.").nullable(),
    reasonPrinted: z.boolean(),
    /** Rechnungen, die eine Korrektur ohne Rechnung in den Büchern betrifft */
    concerns: z
      .array(z.object({ number: z.string().trim().min(1, "Rechnungsnummer fehlt").max(50), issueDate: z.iso.date("Rechnungsdatum fehlt") }))
      .max(50, "Nenne höchstens 50 Rechnungen und sonst den Zeitraum.")
      .nullable(),
  })
  .partial();

/** Titel eines Lieferscheins und einer Auftragsbestätigung; ohne Angabe bleibt er */
export const lieferscheintitelSchema = titel.superRefine(mitTitelpruefung("lieferschein")).optional();
export const bestaetigungstitelSchema = titel.superRefine(mitTitelpruefung("auftragsbestaetigung")).optional();

/** Vorschau beim Tippen: Ob der Titel zur Belegart passt, sagt das Feld und prüft das Speichern */
export const vorschauangabenSchema = rechnungsangabenSchema.extend({ title: titel.optional() });

/** Eine wiederkehrende Rechnung hat ihr Datum aus dem Leistungszeitraum der Vorlage */
export const vorlagenangabenSchema = rechnungsangabenSchema.omit({
  dateKind: true,
  retentionPercent: true,
  retentionAmount: true,
  retentionDue: true,
  exemptionNote: true,
  reason: true,
  reasonPrinted: true,
  concerns: true,
});

export const angebotsangabenSchema = z
  .object({
    paymentTerm: z.nullable(belegbedingungSchema),
    title: titel.superRefine(mitTitelpruefung("angebot")),
    dateKind: datumsart,
  })
  .partial();
