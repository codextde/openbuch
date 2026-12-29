import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { authMiddleware } from "../middleware.ts";
import { geaenderteVorlagen, vorlagenAngleichen } from "../modules/rechnungen/index.ts";
import { kontaktaenderungen } from "../modules/stammdaten/index.ts";

// Was sich an Artikeln und Kunden geändert hat, seit ein Entwurf oder eine Vorlage sie übernommen hat

const TABELLEN = { rechnung: schema.invoices, angebot: schema.quotes, vorlage: schema.recurringInvoices } as const;

/** Geänderte Kundendaten seit dem letzten Speichern des Entwurfs oder der Vorlage */
export const getKontaktaenderungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ art: z.enum(["rechnung", "angebot", "vorlage"]), id: z.uuid() }))
  .handler(async ({ data: { art, id } }) => {
    const beleg = TABELLEN[art];
    const [stand] = await db.select({ contactId: beleg.contactId, updatedAt: beleg.updatedAt }).from(beleg).where(eq(beleg.id, id));
    return stand?.contactId ? { contactId: stand.contactId, aenderungen: await kontaktaenderungen(stand.contactId, stand.updatedAt) } : null;
  });

export const getGeaenderteVorlagen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => geaenderteVorlagen());

export const gleicheVorlagenAn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: z.array(z.uuid()).min(1).max(1000) }))
  .handler(({ data, context }) => vorlagenAngleichen(context.user.id, data.ids));
