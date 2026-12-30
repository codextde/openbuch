import { skontoProblem } from "@haben/core";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { kontaktangaben } from "../../db/openbuch/kontakte.ts";
import { tagsEntfernen, tagsHinzufuegen } from "../tags/index.ts";
import { meldenAlle } from "../webhooks/index.ts";
import { contactUsage, kontaktEntfernen } from "./contact-loeschen.ts";

/*
 * Eine Aktion auf viele Kontakte (Kontaktliste). Alles in einer Transaktion; was bei einem Kontakt nicht geht, bleibt aus
 * und steht mit Namen und Grund im Ergebnis, die übrigen gehen durch.
 */

export const sammelaktionSchema = z.object({
  ids: z.array(z.uuid()).min(1, "Wähle mindestens einen Kontakt.").max(20_000),
  aktion: z.discriminatedUnion("art", [
    z.object({ art: z.literal("archivieren") }),
    z.object({ art: z.literal("wiederherstellen") }),
    z.object({ art: z.literal("loeschen") }),
    z.object({ art: z.literal("tagsHinzufuegen"), tags: z.array(z.string().max(200)).min(1, "Wähle einen Tag.").max(20) }),
    z.object({ art: z.literal("tagsEntfernen"), tagIds: z.array(z.uuid()).min(1, "Wähle einen Tag.").max(20) }),
    /** null = wieder wie in den Firmendaten */
    z.object({
      art: z.literal("zahlungsziel"),
      tage: z.number().int("Zahlungsziel in ganzen Tagen").min(0, "Zahlungsziel: mindestens 0 Tage").max(120, "Zahlungsziel: höchstens 120 Tage").nullable(),
    }),
  ]),
});

export type Sammelaktion = z.output<typeof sammelaktionSchema>["aktion"];

export interface SammelErgebnis {
  geaendert: number;
  ausgelassen: { id: string; name: string; grund: string }[];
}

type Zeile = Pick<typeof schema.contacts.$inferSelect, "id" | "name" | "isCustomer" | "archivedAt" | "skonto" | "paymentTermDays"> & {
  system: string | null;
  in: string | null;
};

const { contacts } = schema;

async function zeilen(tx: Tx, ids: string[]): Promise<Zeile[]> {
  return tx
    .select({
      id: contacts.id,
      name: contacts.name,
      isCustomer: contacts.isCustomer,
      archivedAt: contacts.archivedAt,
      skonto: contacts.skonto,
      paymentTermDays: contacts.paymentTermDays,
      system: kontaktangaben.systemkontakt,
      in: kontaktangaben.zusammengefuehrtIn,
    })
    .from(contacts)
    .leftJoin(kontaktangaben, eq(kontaktangaben.id, contacts.id))
    .where(inArray(contacts.id, ids))
    .orderBy(contacts.id)
    .for("update", { of: contacts });
}

/** Warum die Aktion bei diesem Kontakt nicht geht; null = geht */
async function hindernis(tx: Tx, aktion: Sammelaktion, zeile: Zeile): Promise<string | null> {
  if (aktion.art === "wiederherstellen" && zeile.in) return "mit einem anderen Kontakt zusammengeführt";
  if (aktion.art === "zahlungsziel") {
    if (!zeile.isCustomer) return "kein Kunde";
    const problem = aktion.tage !== null && zeile.skonto ? skontoProblem(zeile.skonto, aktion.tage) : null;
    return problem && "eigenes Skonto läuft länger als das Zahlungsziel";
  }
  if (aktion.art !== "loeschen") return null;
  if (zeile.system) return "steht für alle Belege ohne eigenen Kontakt";
  const verwendet = await contactUsage(zeile.id, tx);
  return verwendet.length > 0 ? verwendet.join(", ") : null;
}

/** Ändert die Kontakte, bei denen es geht, und gibt die zurück, an denen sich etwas geändert hat */
async function anwenden(tx: Tx, aktion: Sammelaktion, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  if (aktion.art === "tagsHinzufuegen") return tagsHinzufuegen(tx, ids, aktion.tags);
  if (aktion.art === "tagsEntfernen") return tagsEntfernen(tx, ids, aktion.tagIds);
  if (aktion.art === "loeschen") {
    for (const id of ids) await kontaktEntfernen(tx, id);
    return ids;
  }
  const unter = inArray(contacts.id, ids);
  const geaendert = await (aktion.art === "zahlungsziel"
    ? tx.update(contacts).set({ paymentTermDays: aktion.tage }).where(unter)
    : tx
        .update(contacts)
        .set({ archivedAt: aktion.art === "archivieren" ? new Date() : null })
        .where(and(unter, aktion.art === "archivieren" ? isNull(contacts.archivedAt) : isNotNull(contacts.archivedAt)))
  ).returning({ id: contacts.id });
  const geaenderte = geaendert.map(({ id }) => id);
  await meldenAlle(tx, "kontakt.geaendert", geaenderte);
  return geaenderte;
}

export async function kontakteSammelaktion(actor: string, { ids, aktion }: z.output<typeof sammelaktionSchema>): Promise<SammelErgebnis> {
  return withActor(actor, async (tx) => {
    const geprueft: { zeile: Zeile; grund: string | null }[] = [];
    for (const zeile of await zeilen(tx, [...new Set(ids)])) geprueft.push({ zeile, grund: await hindernis(tx, aktion, zeile) });
    const geaendert = await anwenden(
      tx,
      aktion,
      geprueft.filter(({ grund }) => grund === null).map(({ zeile }) => zeile.id),
    );
    return {
      geaendert: geaendert.length,
      ausgelassen: geprueft
        .flatMap(({ zeile: { id, name }, grund }) => (grund === null ? [] : [{ id, name, grund }]))
        .sort((a, b) => a.name.localeCompare(b.name, "de")),
    };
  });
}
