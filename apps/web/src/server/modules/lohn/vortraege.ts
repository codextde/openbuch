import { inBasisPoints, inCents, kalenderjahr, monatsname } from "@haben/core";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { lohnVortraege, type VortragWerte } from "../../db/openbuch/lohnbezuege.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { LohnError } from "./employees.ts";

/*
 * Vorträge (docs/lohn-umstieg.md): Beträge des Jahres, die OpenBuch nicht selbst gerechnet hat. Sie gehen in die
 * Lohnsteuerbescheinigung, die Steuer und die Beiträge auf Einmaliges und die UV-Jahresmeldung ein. Ändern lässt sich ein
 * Vortrag jederzeit; eine schon übermittelte Bescheinigung zeigt danach, dass sie eine Korrektur braucht.
 */

export type LohnVortrag = typeof lohnVortraege.$inferSelect;

const cents = inCents(z.number().int().min(0, "Der Betrag darf nicht negativ sein").max(10_000_000_00));
const zehntel = z.number().int().min(0).max(3650);

const werteSchema = z.object({
  arbeitslohn: cents,
  lohnsteuer: cents.optional(),
  soli: cents.optional(),
  kirchensteuer: cents.optional(),
  mehrjaehrig: cents.optional(),
  rvArbeitgeber: cents.optional(),
  rvArbeitnehmer: cents.optional(),
  kvArbeitnehmer: cents.optional(),
  pvArbeitnehmer: cents.optional(),
  avArbeitnehmer: cents.optional(),
  pkvBasis: cents.optional(),
  einmalig: cents.optional(),
  svTage: z.number().int().min(0).max(360).optional(),
  svKv: cents.optional(),
  svPv: cents.optional(),
  svRvAv: cents.optional(),
  zusatzbeitrag: inBasisPoints(z.number().int().min(0).max(2000)).optional(),
  uvEntgelt: cents.optional(),
  uvStunden: z.number().int().min(0).max(1_000_000).optional(),
  bavNr63: cents.optional(),
  bavGefoerdert: cents.optional(),
  bavFoerderbetrag: cents.optional(),
  bavSvFrei: cents.optional(),
  urlaubGenommen: zehntel.optional(),
  resturlaub: zehntel.optional(),
}) satisfies z.ZodType<VortragWerte, unknown>;

export const vortragSchema = z
  .object({
    employeeId: z.uuid(),
    jahr: z.number().int().min(2020).max(2100),
    art: z.enum(["system", "vorarbeitgeber"]),
    /** Letzter Monat aus dem bisherigen Programm */
    bisMonat: z.number().int().min(1).max(12).nullable().default(null),
    bescheinigung: z.enum(["gemeinsam", "getrennt"]).default("gemeinsam"),
    werte: werteSchema,
  })
  .refine((v) => (v.art === "system") === (v.bisMonat !== null), { message: "Wähle den letzten Monat aus dem bisherigen Programm", path: ["bisMonat"] })
  .refine((v) => v.bisMonat === null || (v.werte.svTage ?? 0) <= v.bisMonat * 30, {
    message: "Mehr als 30 Sozialversicherungstage je Monat gibt es nicht",
    path: ["werte", "svTage"],
  })
  .refine((v) => (v.werte.einmalig ?? 0) <= v.werte.arbeitslohn && (v.werte.mehrjaehrig ?? 0) <= v.werte.arbeitslohn, {
    message: "Einmalzahlungen und Abfindungen stecken im Bruttoarbeitslohn und können nicht höher sein",
    path: ["werte", "einmalig"],
  });

/** Vorträge der Personen, neuestes Jahr zuerst; `jahr` schränkt ein */
export async function ladeVortraege(q: Db | Tx, employeeIds: readonly string[], jahr?: number): Promise<LohnVortrag[]> {
  if (employeeIds.length === 0) return [];
  const v = lohnVortraege;
  const zeilen = await q
    .select()
    .from(v)
    .where(and(inArray(v.employeeId, [...employeeIds]), jahr === undefined ? undefined : eq(v.jahr, jahr)))
    .orderBy(asc(v.art));
  return zeilen.sort((a, b) => b.jahr - a.jahr);
}

const alsMonat = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/** Die Monate gelten als anderswo abgerechnet: Dann fehlt für sie weder eine Abrechnung noch eine Meldung */
const externBis = (eintritt: string, jahr: number, bisMonat: number): LohnVermerk => ({
  von: eintritt.slice(0, 7),
  bis: alsMonat(jahr, bisMonat),
  grund: "extern",
});

const gleich = (a: LohnVermerk, b: LohnVermerk) => a.von === b.von && a.bis === b.bis && a.grund === b.grund;
const trifft = (a: LohnVermerk, b: LohnVermerk) => a.von <= (b.bis ?? "9999") && b.von <= (a.bis ?? "9999");

/** Vermerke ohne den des alten Vortrags und mit dem des neuen, soweit die Monate nicht schon einen Grund haben */
function vermerkeMit(vermerke: readonly LohnVermerk[], alt: LohnVermerk | null, neu: LohnVermerk | null): LohnVermerk[] {
  const rest = vermerke.filter((v) => !alt || !gleich(v, alt));
  return neu && !rest.some((v) => trifft(v, neu)) ? [...rest, neu].sort((a, b) => a.von.localeCompare(b.von)) : rest;
}

/** Ein Vortrag bis Dezember gilt nur für die Märzklausel (§ 23a Abs. 4 SGB IV); ohne diese Werte kämen falsche Beiträge heraus */
function fehltFuerMaerzklausel(e: typeof schema.employees.$inferSelect, v: Pick<z.output<typeof vortragSchema>, "bisMonat" | "werte">): string[] {
  if (v.bisMonat !== 12 || e.art !== "beschaeftigt") return [];
  const { svTage, svKv, svRvAv, zusatzbeitrag } = v.werte;
  return [
    ...(svTage === undefined ? ["die Sozialversicherungstage"] : []),
    ...(svKv === undefined ? ["das beitragspflichtige Entgelt in der Krankenversicherung"] : []),
    ...(svRvAv === undefined ? ["das beitragspflichtige Entgelt in der Rentenversicherung"] : []),
    ...(zusatzbeitrag === undefined && e.krankenversicherung === "gesetzlich" ? ["der Zusatzbeitrag der Kasse im Dezember"] : []),
  ];
}

async function person(tx: Tx, id: string) {
  const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  return e;
}

export async function saveVortrag(actor: string, input: z.input<typeof vortragSchema>): Promise<string> {
  const v = vortragSchema.parse(input);
  return withActor(actor, async (tx) => {
    const e = await person(tx, v.employeeId);
    if (kalenderjahr(e.eintritt) > v.jahr) throw new LohnError(`Der Eintritt war erst ${kalenderjahr(e.eintritt)}.`);
    const fehlt = fehltFuerMaerzklausel(e, v);
    if (fehlt.length > 0) throw new LohnError(`Für ${v.jahr} fehlen: ${fehlt.join(", ")}.`);
    const [vorher] = await tx
      .select()
      .from(lohnVortraege)
      .where(and(eq(lohnVortraege.employeeId, e.id), eq(lohnVortraege.jahr, v.jahr), eq(lohnVortraege.art, v.art)));
    if (v.bisMonat !== null) {
      if (alsMonat(v.jahr, v.bisMonat) < e.eintritt.slice(0, 7)) throw new LohnError("Der letzte Monat liegt vor dem Eintritt.");
      await pruefeAbrechnungen(tx, e.id, v.jahr, v.bisMonat);
      const lohnVermerke = vermerkeMit(
        e.lohnVermerke,
        vorher?.bisMonat ? externBis(e.eintritt, vorher.jahr, vorher.bisMonat) : null,
        externBis(e.eintritt, v.jahr, v.bisMonat),
      );
      await tx.update(schema.employees).set({ lohnVermerke, updatedAt: new Date() }).where(eq(schema.employees.id, e.id));
    }
    const werte = { bisMonat: v.bisMonat, bescheinigung: v.bisMonat === 12 ? ("getrennt" as const) : v.bescheinigung, werte: v.werte };
    if (vorher) {
      await tx
        .update(lohnVortraege)
        .set({ ...werte, updatedAt: new Date() })
        .where(eq(lohnVortraege.id, vorher.id));
      return vorher.id;
    }
    const [neu] = await tx
      .insert(lohnVortraege)
      .values({ employeeId: e.id, jahr: v.jahr, art: v.art, ...werte })
      .returning({ id: lohnVortraege.id });
    return neu!.id;
  });
}

/** Ein Monat zählt entweder als Abrechnung oder im Vortrag */
async function pruefeAbrechnungen(tx: Tx, employeeId: string, jahr: number, bisMonat: number): Promise<void> {
  const p = schema.payslips;
  const [schon] = await tx
    .select({ month: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, jahr), lte(p.month, bisMonat), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.month))
    .limit(1);
  if (schon) throw new LohnError(`Für ${monatsname(jahr, schon.month)} gibt es hier schon eine Abrechnung. Der Vortrag kann nur die Monate davor enthalten.`);
}

export async function loescheVortrag(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [v] = await tx.delete(lohnVortraege).where(eq(lohnVortraege.id, id)).returning();
    if (!v) throw new LohnError("Den Vortrag gibt es nicht mehr.");
    if (v.bisMonat === null) return;
    const e = await person(tx, v.employeeId);
    await tx
      .update(schema.employees)
      .set({ lohnVermerke: vermerkeMit(e.lohnVermerke, externBis(e.eintritt, v.jahr, v.bisMonat), null), updatedAt: new Date() })
      .where(eq(schema.employees.id, e.id));
  });
}
