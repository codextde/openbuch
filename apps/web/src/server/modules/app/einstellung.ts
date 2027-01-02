import { inArray } from "drizzle-orm";
import { appErlaubt, geraeteDerFirma, geraeteDerPerson } from "../../app-geraete.ts";
import { db, schema } from "../../db/index.ts";

/** Für den Inhaber: ob die App erlaubt ist, und alle Geräte dieser Firma mit ihrer Person */
export async function appEinstellung() {
  const [erlaubt, geraete] = await Promise.all([appErlaubt(), geraeteDerFirma()]);
  const { user } = schema;
  const ids = [...new Set(geraete.map(({ userId }) => userId))];
  const personen = ids.length > 0 ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)) : [];
  const namen = new Map(personen.map(({ id, name }) => [id, name]));
  return {
    erlaubt,
    geraete: geraete.map(({ id, geraet, verbundenAt, zuletztAt, userId }) => ({
      id,
      geraet,
      verbundenAt,
      zuletztAt,
      wo: namen.get(userId) ?? "Entfernter Zugang",
    })),
  };
}

/** Die eigenen Geräte; mit mehreren Firmen nennt jedes seine */
export const meineGeraete = async (userId: string) =>
  (await geraeteDerPerson(userId)).map(({ id, geraet, verbundenAt, zuletztAt, firmenname }) => ({ id, geraet, verbundenAt, zuletztAt, wo: firmenname }));
