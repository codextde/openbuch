import { z } from "zod";
import { externalReferenceSchema } from "../rechnungen/index.ts";
import { belegFilter } from "./openbuch/listen.ts";
import { pageQuery } from "./schemas.ts";

/** Filter von GET /rechnungen */
export const invoiceQuerySchema = z
  .object({
    status: z.enum(["draft", "final"]).optional(),
    kind: z.enum(["rechnung", "storno", "korrektur"]).optional(),
    contactId: z.uuid().optional(),
    externalSource: z.string().trim().min(1).max(40).optional().describe("Nur Rechnungen dieser Plattform"),
    externalId: externalReferenceSchema.shape.externalId
      .optional()
      .describe("Mit externalSource: die Rechnung zu dieser Bestellung, nach einem Storno die jüngste"),
    recurringId: z.uuid().optional().describe("Nur Rechnungen aus dieser Vorlage, auch mit anderen zusammengefasste"),
    ...belegFilter,
    overdue: z.enum(["true", "false"]).optional().describe("true: nur überfällige, false: ohne sie"),
    ...pageQuery,
  })
  .strict();
