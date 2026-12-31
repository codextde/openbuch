import { kalenderjahr, type UvTarifstelle, type UvZuordnung } from "@haben/core";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { uvStunden, uvTarifstellen, uvZuordnungen } from "../../db/openbuch/unfallversicherung.ts";
import { LohnError } from "./employees.ts";

/* Gefahrtarifstellen, Zuordnung der Personen und aufgezeichnete Stunden (docs/lohn-unfallversicherung.md) */

export interface UvDaten {
  tarifstellen: UvTarifstelle[];
  zuordnungen: (UvZuordnung & { id: string; employeeId: string })[];
  stunden: { employeeId: string; jahr: number; stunden: number }[];
}

export async function ladeUv(q: Db | Tx = db): Promise<UvDaten> {
  const [tarifstellen, zuordnungen, stunden] = await Promise.all([
    q.select().from(uvTarifstellen).orderBy(asc(uvTarifstellen.nummer), asc(uvTarifstellen.abJahr)),
    q.select().from(uvZuordnungen).orderBy(asc(uvZuordnungen.ab)),
    q.select().from(uvStunden),
  ]);
  return {
    tarifstellen: tarifstellen.map(({ createdAt: _, ...t }) => t),
    zuordnungen: zuordnungen.map(({ createdAt: _, updatedAt: __, ...z }) => z),
    stunden: stunden.map(({ employeeId, jahr, stunden: s }) => ({ employeeId, jahr, stunden: s })),
  };
}

const jahr = z.number().int().min(2000).max(2100);

export const tarifstelleSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    nummer: z.string().trim().min(1, "Trag die Nummer der Gefahrtarifstelle ein.").max(8, "Eine Gefahrtarifstelle hat höchstens 8 Zeichen."),
    name: z.string().trim().max(100).default(""),
    abJahr: jahr,
    bisJahr: jahr.nullable().default(null),
  })
  .refine((t) => t.bisJahr === null || t.bisJahr >= t.abJahr, "Das letzte Jahr liegt vor dem ersten.");

export async function saveTarifstelle(actor: string, input: z.input<typeof tarifstelleSchema>): Promise<void> {
  const { id, ...t } = tarifstelleSchema.parse(input);
  await withActor(actor, async (tx) => {
    const gleiche = await tx.select().from(uvTarifstellen).where(eq(uvTarifstellen.nummer, t.nummer));
    if (gleiche.some((g) => g.id !== id && g.abJahr <= (t.bisJahr ?? 9999) && t.abJahr <= (g.bisJahr ?? 9999))) {
      throw new LohnError(`Die Gefahrtarifstelle ${t.nummer} gibt es in diesem Zeitraum schon.`);
    }
    if (!id) return void (await tx.insert(uvTarifstellen).values(t));
    const geaendert = await tx.update(uvTarifstellen).set(t).where(eq(uvTarifstellen.id, id)).returning({ id: uvTarifstellen.id });
    if (geaendert.length === 0) throw new LohnError("Die Gefahrtarifstelle gibt es nicht mehr.");
  });
}

export async function loescheTarifstelle(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const benutzt = await tx.select({ anteile: uvZuordnungen.anteile }).from(uvZuordnungen);
    if (benutzt.some((z) => z.anteile.some((a) => a.tarifstelle === id))) {
      throw new LohnError("Dieser Gefahrtarifstelle sind Personen zugeordnet. Trag stattdessen das letzte Jahr ein, für das sie gilt.");
    }
    await tx.delete(uvTarifstellen).where(eq(uvTarifstellen.id, id));
  });
}

export const zuordnungSchema = z.object({
  employeeId: z.uuid(),
  ab: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Wähl den Monat, ab dem die Zuordnung gilt."),
  anteile: z
    .array(z.object({ tarifstelle: z.uuid(), anteil: z.number().int().min(1).max(10_000) }))
    .min(1, "Wähl mindestens eine Gefahrtarifstelle.")
    .refine((a) => new Set(a.map((x) => x.tarifstelle)).size === a.length, "Jede Gefahrtarifstelle steht nur einmal da.")
    .refine((a) => a.reduce((s, x) => s + x.anteil, 0) === 10_000, "Die Anteile ergeben zusammen nicht 100 %."),
});

export async function saveZuordnung(actor: string, input: z.input<typeof zuordnungSchema>): Promise<void> {
  const { employeeId, ab, anteile } = zuordnungSchema.parse(input);
  await withActor(actor, async (tx) => {
    const imJahr = await tx.select().from(uvTarifstellen);
    const j = kalenderjahr(ab);
    const fremd = anteile.find((a) => !imJahr.some((t) => t.id === a.tarifstelle && t.abJahr <= j && (t.bisJahr === null || t.bisJahr >= j)));
    if (fremd) throw new LohnError(`Eine der Gefahrtarifstellen gilt ${j} nicht.`);
    await tx
      .insert(uvZuordnungen)
      .values({ employeeId, ab: `${ab}-01`, anteile })
      .onConflictDoUpdate({ target: [uvZuordnungen.employeeId, uvZuordnungen.ab], set: { anteile, updatedAt: new Date() } });
  });
}

export async function loescheZuordnung(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(uvZuordnungen).where(eq(uvZuordnungen.id, id)));
}

export const uvStundenSchema = z.object({
  employeeId: z.uuid(),
  jahr,
  /** Ganze Stunden im Jahr; null nimmt wieder die gerechneten */
  stunden: z.number().int().min(0).max(8_784, "Mehr Stunden hat ein Jahr nicht.").nullable(),
});

export async function saveUvStunden(actor: string, input: z.input<typeof uvStundenSchema>): Promise<void> {
  const { employeeId, jahr: j, stunden } = uvStundenSchema.parse(input);
  await withActor(actor, async (tx) => {
    if (stunden === null) return void (await tx.delete(uvStunden).where(and(eq(uvStunden.employeeId, employeeId), eq(uvStunden.jahr, j))));
    await tx
      .insert(uvStunden)
      .values({ employeeId, jahr: j, stunden: stunden * 100 })
      .onConflictDoUpdate({ target: [uvStunden.employeeId, uvStunden.jahr], set: { stunden: stunden * 100, updatedAt: new Date() } });
  });
}
