import { z } from "zod";

/** Nur die Markierung „als versendet“ (#4488, #4536), nicht die E-Mails aus Haben */
export const versandAusgabe = {
  sentOn: z.iso
    .date()
    .nullable()
    .describe(
      "Von Hand oder über die API als versendet markiert: an welchem Tag; null = keine Markierung. E-Mails, die Haben selbst verschickt, stehen hier nicht",
    ),
  sentChannel: z.enum(["email", "post", "personal", "other"]).nullable().describe("Weg zur Markierung; null = keine"),
};
