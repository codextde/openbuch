import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { openbuchPostfach as t } from "../../../db/openbuch/postfach.ts";
import { loadMailSettings } from "../../mail/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";

export const postfachZusatzSchema = z.object({
  adresse: z.union([z.literal(""), z.email("Diese E-Mail-Adresse stimmt nicht.").max(320)]),
  rueckmeldung: z.boolean(),
});

/** Adresse für Lieferanten und ob freigegebene Absender eine Rückmeldung bekommen */
export async function postfachZusatz() {
  const [zeile] = await db.select({ adresse: t.adresse, rueckmeldung: t.rueckmeldung }).from(t).where(eq(t.id, 1));
  return zeile ?? { adresse: "", rueckmeldung: false };
}

/** Für die Karte in den Einstellungen */
export const postfachKarte = async () => ({ ...(await postfachZusatz()), firma: (await loadCompany()).name, versand: (await loadMailSettings()) !== null });

export async function speicherePostfachZusatz(actor: string, input: z.input<typeof postfachZusatzSchema>): Promise<void> {
  const werte = postfachZusatzSchema.parse(input);
  await withActor(actor, (tx) =>
    tx
      .insert(t)
      .values({ id: 1, ...werte })
      .onConflictDoUpdate({ target: t.id, set: werte }),
  );
}
