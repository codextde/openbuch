import { plzProblem } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { ANSCHRIFT_ARTEN, fuerLieferung, fuerRechnung } from "../../../lib/empfaenger.ts";
import { MAX_LIEFERANSCHRIFTEN } from "../../../lib/invoice.ts";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { melden } from "../webhooks/index.ts";
import { glnSchema } from "./kontaktangaben.ts";

/*
 * Lieferanschriften (#913): am Beleg als Kopie (`delivery_address` an Rechnung und Angebot, Schema hier, weil der Kontakt
 * dieselbe Form speichert), am Kontakt als Liste gespeicherter mit höchstens einer Vorgabe für neue Belege.
 * Längen wie die Anschrift am Kontakt; Ort und PLZ sind Pflicht, weil XRechnung sie in BG-15 verlangt (BR-DE-10, BR-DE-11).
 */
export const deliveryAddressSchema = z
  .object({
    name: z.string().trim().min(1, "Empfänger fehlt").max(200),
    adresszusatz: z.string().trim().max(100).optional(),
    strasse: z.string().trim().min(1, "Straße fehlt").max(200),
    plz: z.string().trim().min(1, "PLZ fehlt").max(10),
    ort: z.string().trim().min(1, "Ort fehlt").max(100),
    land: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, "Ländercode wie DE"),
    /** GLN des Lieferorts, in der E-Rechnung BT-71 */
    gln: glnSchema.optional(),
  })
  .superRefine((address, ctx) => {
    const problem = plzProblem(address.land, address.plz);
    if (problem) ctx.addIssue({ code: "custom", path: ["plz"], message: problem });
  });

export const lieferanschriftenSchema = z
  .array(
    deliveryAddressSchema.extend({
      vorgabe: z.boolean(),
      bezeichnung: z.string().trim().max(60).optional(),
      /** Wofür sie gilt; ohne Angabe für die Lieferung */
      art: z.enum(ANSCHRIFT_ARTEN).optional(),
      /** Bei Rechnungen an diese Anschrift statt der Adressen am Kontakt */
      email: z.union([z.literal(""), z.email("E-Mail-Adresse der Anschrift ist ungültig")]).optional(),
    }),
  )
  .max(MAX_LIEFERANSCHRIFTEN, `Höchstens ${MAX_LIEFERANSCHRIFTEN} Anschriften je Kontakt`)
  .refine((list) => list.filter((a) => a.vorgabe && fuerLieferung(a)).length <= 1, "Höchstens eine Lieferanschrift ist Vorgabe")
  .refine((list) => list.filter((a) => a.vorgabe && fuerRechnung(a)).length <= 1, "Höchstens eine Rechnungsanschrift ist Vorgabe");

export type Lieferanschrift = z.output<typeof lieferanschriftenSchema>[number];

class LieferanschriftError extends UserError {}

/** Ersetzt die gespeicherten Lieferanschriften des Kontakts; das erhöht wie jede Änderung am Kontakt seine Version */
export async function setLieferanschriften(actor: string, contactId: string, input: z.input<typeof lieferanschriftenSchema>): Promise<void> {
  const lieferanschriften = lieferanschriftenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const updated = await tx.update(schema.contacts).set({ lieferanschriften }).where(eq(schema.contacts.id, contactId)).returning({ id: schema.contacts.id });
    if (updated.length === 0) throw new LieferanschriftError("Kontakt nicht gefunden.");
    await melden(tx, "kontakt.geaendert", contactId);
  });
}
