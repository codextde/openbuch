import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { kanzleiversand } from "../../db/openbuch/kanzleiversand.ts";
import { today } from "../../today.ts";

const adresse = z.union([z.literal(""), z.email("Das ist keine E-Mail-Adresse.").max(200)]);

export const kanzleiversandSchema = z
  .object({
    aktiv: z.boolean(),
    adresseEingang: adresse,
    adresseAusgang: adresse,
    ab: z.iso.date("Gib einen Tag an."),
    nurGebucht: z.boolean(),
    mitXml: z.boolean(),
  })
  .refine((v) => !v.aktiv || v.adresseEingang !== "" || v.adresseAusgang !== "", {
    path: ["adresseEingang"],
    message: "Trag mindestens eine Adresse ein.",
  });
export type Kanzleiversand = z.output<typeof kanzleiversandSchema>;

/** Unter welcher Adresse ein Versand vermerkt ist: Groß- und Kleinschreibung macht kein anderes Postfach (RFC 5321, 2.4) */
export const adressSchluessel = (eingegeben: string): string => eingegeben.toLowerCase();

export async function ladeKanzleiversand(): Promise<Kanzleiversand> {
  const [row] = await db.select().from(kanzleiversand).where(eq(kanzleiversand.id, 1));
  if (!row) return { aktiv: false, adresseEingang: "", adresseAusgang: "", ab: `${today().slice(0, 8)}01`, nurGebucht: true, mitXml: false };
  const { aktiv, adresseEingang, adresseAusgang, ab, nurGebucht, mitXml } = row;
  return { aktiv, adresseEingang, adresseAusgang, ab, nurGebucht, mitXml };
}

/** Gehen Belege danach an eine Adresse, an die sie bisher nicht gingen? Dafür verlangt die Server Function eine frische Anmeldung */
export async function kanzleiversandGeaendert(neu: Kanzleiversand): Promise<boolean> {
  const alt = await ladeKanzleiversand();
  if (!neu.aktiv) return false;
  return (
    !alt.aktiv ||
    adressSchluessel(neu.adresseEingang) !== adressSchluessel(alt.adresseEingang) ||
    adressSchluessel(neu.adresseAusgang) !== adressSchluessel(alt.adresseAusgang)
  );
}

export async function speichereKanzleiversand(actor: string, werte: Kanzleiversand): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(kanzleiversand)
      .values({ id: 1, ...werte })
      .onConflictDoUpdate({ target: kanzleiversand.id, set: { ...werte, updatedAt: sql`now()` } }),
  );
}
