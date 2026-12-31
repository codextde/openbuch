import { inCents, kalenderjahr, monatsname, PFAENDUNG_ARTEN, type PfaendungArt, pfaendungFehler } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { pfaendungen } from "../../db/openbuch/lohn-vertraege.ts";
import { festeMonate } from "./bezuege-speichern.ts";
import { LohnError } from "./employees.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";
import { pfaendungenDerPerson } from "./pfaendungen.ts";
import { ibanSchema } from "./vertrag-schema.ts";

export type { PfaendungStand } from "./pfaendungen.ts";

/* Pfändungen eintragen, ändern und löschen (pfaendungen.ts); festgeschriebene Monate behalten, was sie einbehalten haben */

const cents = inCents(z.number().int().min(0).max(100_000_000_00)).nullable().default(null);
const monat = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM");
const text = (laenge: number) => z.string().trim().max(laenge).default("");

export const pfaendungSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    employeeId: z.uuid(),
    art: z.enum(Object.keys(PFAENDUNG_ARTEN) as [PfaendungArt, ...PfaendungArt[]]),
    glaeubiger: z.string().trim().min(1, "Der Gläubiger fehlt").max(70),
    aktenzeichen: text(60),
    zugestelltAm: z.iso.date("Der Tag der Zustellung fehlt"),
    /** Entscheidet den Rang, wenn am selben Tag mehrere kamen */
    zugestelltUm: z
      .string()
      .regex(/^(([01]\d|2[0-3]):[0-5]\d)?$/, "Uhrzeit im Format HH:MM")
      .default(""),
    /** Erster und letzter betroffener Lohn */
    ab: monat,
    bis: monat.nullable().default(null),
    forderung: cents.refine((n) => n !== 0, "Die Forderung ist 0"),
    unterhaltspflichten: z.number().int().min(0).max(5, "Mehr als fünf Unterhaltspflichten ändern den Betrag nicht").default(0),
    freibetrag: cents,
    betrag: cents.refine((n) => n !== 0, "Der Betrag ist 0"),
    iban: ibanSchema,
    zweck: text(140),
    erklaertAm: z.iso.date().nullable().default(null),
  })
  .refine((p) => p.bis === null || p.bis >= p.ab, "Der letzte Lohn liegt vor dem ersten")
  .superRefine((p, ctx) => {
    const fehler = pfaendungFehler(p);
    if (fehler) ctx.addIssue({ code: "custom", message: fehler });
  });

const alsDatum = (m: string) => `${m}-01`;
const nameDes = (m: string) => monatsname(kalenderjahr(alsDatum(m)), Number(m.slice(5, 7)));

async function gesperrt(tx: Tx, employeeId: string, id: string) {
  const [zeile] = await tx
    .select()
    .from(pfaendungen)
    .where(and(eq(pfaendungen.id, id), eq(pfaendungen.employeeId, employeeId)))
    .for("update");
  if (!zeile) throw new LohnError("Diese Pfändung gibt es nicht mehr.");
  return zeile;
}

async function sperrePerson(tx: Tx, employeeId: string) {
  const [e] = await tx.select({ id: schema.employees.id }).from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
  if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
}

export async function savePfaendung(actor: string, input: z.input<typeof pfaendungSchema>): Promise<string> {
  const { id, employeeId, ab, bis, ...p } = pfaendungSchema.parse(input);
  return withActor(actor, async (tx) => {
    await sperrePerson(tx, employeeId);
    const vorher = id === null ? null : await gesperrt(tx, employeeId, id);
    const fest = (await festeMonate(tx, employeeId)).at(-1);
    if (fest && ab <= fest && vorher?.ab !== alsDatum(ab)) {
      throw new LohnError(
        `Der ${nameDes(fest)} ist festgeschrieben. Die Pfändung gilt frühestens ab dem Lohn danach; soll sie früher gelten, storniere zuerst die Abrechnungen.`,
      );
    }
    const werte = { ...p, ab: alsDatum(ab), bis: bis && alsDatum(bis) };
    const [zeile] =
      id === null
        ? await tx
            .insert(pfaendungen)
            .values({ employeeId, ...werte })
            .returning({ id: pfaendungen.id })
        : await tx
            .update(pfaendungen)
            .set({ ...werte, updatedAt: new Date() })
            .where(eq(pfaendungen.id, id))
            .returning({ id: pfaendungen.id });
    await entwuerfeNeuRechnen(tx, employeeId, [werte.ab, vorher?.ab ?? werte.ab].sort()[0]!);
    return zeile!.id;
  });
}

/** Löscht eine Pfändung, solange keine festgeschriebene Abrechnung etwas dafür einbehalten hat */
export async function loeschePfaendung(actor: string, { id, employeeId }: { id: string; employeeId: string }): Promise<void> {
  await withActor(actor, async (tx) => {
    await sperrePerson(tx, employeeId);
    const vorher = await gesperrt(tx, employeeId, id);
    const stand = (await pfaendungenDerPerson(tx, employeeId)).find((p) => p.id === id);
    if (stand && stand.abrechnungen > 0) throw new LohnError("Für diese Pfändung ist schon Lohn einbehalten. Trag stattdessen den letzten Lohn ein.");
    await tx.delete(pfaendungen).where(eq(pfaendungen.id, id));
    await entwuerfeNeuRechnen(tx, employeeId, vorher.ab);
  });
}
