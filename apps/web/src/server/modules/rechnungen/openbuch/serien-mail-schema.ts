import { z } from "zod";

/* Eigene Datei ohne Datenbank, damit recurring-schema.ts sie beim Laden nutzen kann */

/** Text der E-Mail einer wiederkehrenden Rechnung: eine benannte Vorlage oder ein eigener, nur für diese; ohne beides die Standardvorlage */
export const serienmailSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("vorlage"), id: z.string().min(1).max(40) }),
  z.object({ art: z.literal("text"), subject: z.string().trim().min(1, "Betreff fehlt").max(300), body: z.string().trim().min(1, "Text fehlt").max(5000) }),
]);
