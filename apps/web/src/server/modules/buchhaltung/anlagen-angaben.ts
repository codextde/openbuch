import { naechsteInventarnummer } from "@haben/core";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { type Antrieb, ANTRIEBE, anlagenAngaben } from "../../db/openbuch/anlagen.ts";
import { type Asset, AssetUserError } from "./assets.ts";

/* Inventarnummer, Standort und Antrieb einer Anlage: Sie ändern keine Buchung und lassen sich deshalb immer pflegen */

const text = z.string().trim().max(120).default("");

export const anlagenAngabenSchema = z.object({
  id: z.uuid(),
  inventarnummer: z.string().trim().max(60).default(""),
  seriennummer: text,
  standort: text,
  person: text,
  /** Nur Fahrzeuge; null = nicht angegeben */
  antrieb: z.enum(ANTRIEBE).nullable().default(null),
});
export type AnlagenAngabenInput = z.input<typeof anlagenAngabenSchema>;

/** Antrieb für die Anlage AVEÜR: aus der Privatnutzung, wo er dort schon steht, sonst wie angegeben; null = offen */
export function antriebDerAnlage(asset: Pick<Asset, "kind" | "method" | "privateUse">, angabe: Antrieb | null): Antrieb | null {
  if (asset.kind !== "kfz") return null;
  if (asset.method === "elektro") return "elektro";
  if (asset.privateUse && asset.privateUse.vehicle !== "fahrrad") return asset.privateUse.drive === "verbrenner" ? "andere" : asset.privateUse.drive;
  return angabe;
}

export async function angabenDerAnlagen(q: Db | Tx = db): Promise<Map<string, typeof anlagenAngaben.$inferSelect>> {
  return new Map((await q.select().from(anlagenAngaben)).map((a) => [a.assetId, a]));
}

/** Angaben einer Anlage mit dem Vorschlag für die Inventarnummer, solange sie keine hat */
export async function anlagenAngabenFuer(id: string) {
  const alle = await angabenDerAnlagen();
  const { inventarnummer = null, seriennummer = "", standort = "", person = "", antrieb = null, ersetztId = null } = alle.get(id) ?? {};
  const vergeben = [...alle.values()].flatMap((a) => a.inventarnummer ?? []);
  return { inventarnummer, seriennummer, standort, person, antrieb, ersetztId, vorschlag: naechsteInventarnummer(vergeben) };
}

export async function anlagenAngabenSpeichern(actor: string, input: AnlagenAngabenInput): Promise<void> {
  const { id, inventarnummer: nummer, ...rest } = anlagenAngabenSchema.parse(input);
  const inventarnummer = nummer || null;
  await withActor(actor, async (tx) => {
    const [asset] = await tx.select({ kind: schema.assets.kind }).from(schema.assets).where(eq(schema.assets.id, id)).for("update");
    if (!asset) throw new AssetUserError("Anlage nicht gefunden.");
    if (rest.antrieb && asset.kind !== "kfz") throw new AssetUserError("Einen Antrieb haben nur Fahrzeuge.");
    if (inventarnummer) {
      const [andere] = await tx
        .select({ name: schema.assets.name })
        .from(anlagenAngaben)
        .innerJoin(schema.assets, eq(schema.assets.id, anlagenAngaben.assetId))
        .where(
          and(
            sql`lower(${anlagenAngaben.inventarnummer}) = lower(${inventarnummer})`,
            ne(anlagenAngaben.assetId, id),
            isNotNull(anlagenAngaben.inventarnummer),
          ),
        );
      if (andere) throw new AssetUserError(`Die Inventarnummer ${inventarnummer} hat schon „${andere.name}“.`);
    }
    const werte = { ...rest, inventarnummer };
    await tx
      .insert(anlagenAngaben)
      .values({ assetId: id, ...werte })
      .onConflictDoUpdate({ target: anlagenAngaben.assetId, set: werte });
  });
}
