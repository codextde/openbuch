import { monatsgrenzen, monatsname, wagenBrauchtFahrten } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { dienstwagenFahrten } from "../../db/openbuch/lohn-fahrzeuge.ts";
import { festeMonate } from "./bezuege-speichern.ts";
import { monatText } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { imMonat } from "./lohndaten.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

/* Fahrten mit dem Dienstwagen eintragen (dienstwagen-fahrten.ts); ein festgeschriebener Monat behält seine */

const km = z.number().int("Kilometer als ganze Zahl").min(0).max(100_000);
export const dienstwagenFahrtenSchema = z.object({
  employeeId: z.uuid(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  tage: z.array(z.number().int().min(1).max(31)).max(31),
  kmPrivat: km.default(0),
  kmWege: km.default(0),
});

export async function saveDienstwagenFahrten(actor: string, input: z.input<typeof dienstwagenFahrtenSchema>): Promise<void> {
  const { employeeId, year, month, ...f } = dienstwagenFahrtenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    if (rows.length === 0) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const [e] = await imMonat(tx, rows, year, month);
    const d = e!.dienstwagen;
    if (!wagenBrauchtFahrten(d)) throw new LohnError("Für diesen Dienstwagen sind keine Fahrten einzutragen.");
    if ((await festeMonate(tx, employeeId)).includes(monatText(year, month))) {
      throw new LohnError(`Der ${monatsname(year, month)} ist festgeschrieben. Storniere die Abrechnung, dann kannst du die Fahrten ändern.`);
    }
    const { erster: monat, letzter } = monatsgrenzen(year, month);
    const tage = [...new Set(f.tage)].sort((a, b) => a - b);
    const datum = (t: number) => `${monat.slice(0, 8)}${String(t).padStart(2, "0")}`;
    if (tage.some((t) => datum(t) > letzter)) throw new LohnError("Diesen Tag gibt es im Monat nicht.");
    if (tage.some((t) => datum(t) < d!.ab || (d!.bis !== null && datum(t) > d!.bis))) {
      throw new LohnError("An einem der Tage war der Dienstwagen noch nicht oder nicht mehr überlassen.");
    }
    const werte = { tage, kmPrivat: f.kmPrivat, kmWege: f.kmWege };
    await tx
      .insert(dienstwagenFahrten)
      .values({ employeeId, monat, ...werte })
      .onConflictDoUpdate({ target: [dienstwagenFahrten.employeeId, dienstwagenFahrten.monat], set: { ...werte, updatedAt: new Date() } });
    await entwuerfeNeuRechnen(tx, employeeId, monat);
  });
}
