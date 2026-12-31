import { z } from "zod";
import { bestaetigungstitelSchema } from "../belegangaben-schema.ts";
import { quoteDraftSchema } from "../quote-draft-schema.ts";

/** Titel einer Auftragsbestätigung, mit und ohne Angebot */
export const bestaetigungstitel = bestaetigungstitelSchema.describe(
  "Eigener Titel statt „Auftragsbestätigung“, höchstens 60 Zeichen; null oder leer = der übliche",
);

/** Angaben einer direkt geschriebenen Auftragsbestätigung, die sonst aus dem Angebot kommen */
export const bestaetigungskopf = {
  title: bestaetigungstitel,
  dateKind: z
    .enum(["lieferung"])
    .nullable()
    .optional()
    .describe("lieferung = das Datum heißt Lieferdatum oder Lieferzeitraum; null oder ohne Angabe = Leistungsdatum oder Leistungszeitraum"),
  letterheadProfileId: quoteDraftSchema.shape.letterheadProfileId.describe(
    "Markenprofil aus /markenprofile, ohne Angabe das des Kunden, sonst das Standardprofil; null = Standardprofil. Lieferschein und Rechnung übernehmen es",
  ),
};
