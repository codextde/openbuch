import {
  AUSGLEICH_PFLICHT_AB,
  type AusgleichErgebnis,
  type Bundesland,
  erstatteteSteuern,
  jahresausgleich,
  JAHRESAUSGLEICH,
  kalenderjahrZeitraum,
  nachDemNetto,
  steuernGesamt,
} from "@haben/core";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { jahresausgleiche } from "../../db/openbuch/lohn-steuer.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { monateVorDezember, unterbrechungen } from "./ausgleich-monate.ts";
import { berechneMonat } from "./berechnung.ts";
import { type Employee, LohnError } from "./employees.ts";
import { beschaeftigteImMonat, entwuerfeNeuRechnen } from "./payroll.ts";

/*
 * Lohnsteuer-Jahresausgleich (§ 42b EStG, docs/lohn-jahresausgleich.md): Wer ihn bekommt, legt der Betrieb je Person fest;
 * gerechnet wird mit der Abrechnung für Dezember (jahresausgleich.ts in @haben/core).
 */

/** Ergebnis mit dem Dezember, wie er heute gerechnet würde, oder warum er noch nicht zu rechnen ist */
async function vorschau(e: Employee, jahr: number, land: Bundesland): Promise<AusgleichErgebnis> {
  const monate = await monateVorDezember(db, e.id, jahr);
  const basis = {
    jahr,
    bundesland: land,
    geburtsdatum: e.geburtsdatum,
    eintritt: e.eintritt,
    austritt: e.austritt,
    unterbrechungen: unterbrechungen(e, jahr, land),
  };
  const dezember = await berechneMonat(db, e, jahr, 12, land);
  if (!dezember.ok) {
    const ohne = jahresausgleich({ ...basis, monate });
    return { ok: false, gruende: ohne.ok || ohne.gruende.length === 0 ? [`Dezember: ${dezember.meldung}`] : ohne.gruende };
  }
  const zeile = { ...dezember, monat: 12, stammdaten: dezember.mitarbeiter.lohn, zuschuss: nachDemNetto(dezember).zuschuss };
  return jahresausgleich({ ...basis, monate: [...monate, zeile] });
}

/** Alle am 31. Dezember Beschäftigten: Erstattung oder Gründe dagegen, und ob der Betrieb dazu verpflichtet ist */
export async function ausgleichUebersicht(jahr: number) {
  const [{ bundesland }, alle, gewaehlt] = await Promise.all([
    loadCompany(),
    beschaeftigteImMonat(jahr, 12, db),
    db.select().from(jahresausgleiche).where(eq(jahresausgleiche.jahr, jahr)),
  ]);
  const silvester = kalenderjahrZeitraum(jahr).bis;
  const amJahresende = alle.filter((e) => e.eintritt <= silvester && (e.austritt === null || e.austritt >= silvester));
  const p = schema.payslips;
  const dezember = await db
    .select({ employeeId: p.employeeId, bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, jahr), eq(p.month, 12), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  const personen = await Promise.all(
    amJahresende.map(async (e) => {
      const fest = dezember.find((d) => d.employeeId === e.id);
      const zeile = gewaehlt.find((g) => g.employeeId === e.id);
      return {
        id: e.id,
        name: `${e.vorname} ${e.nachname}`,
        personalnummer: e.personalnummer,
        minijob: e.art === "minijob",
        durchfuehren: zeile?.durchfuehren ?? null,
        grund: zeile?.grund ?? "",
        /** Mit dem Dezember festgeschrieben: erstatteter Betrag, 0 ohne */
        festgeschrieben: fest
          ? { erstattung: steuernGesamt(erstatteteSteuern(fest.bestandteile)), mitAusgleich: fest.bestandteile.some((b) => b.lohnart === JAHRESAUSGLEICH) }
          : null,
        ergebnis: bundesland && !fest ? await vorschau(e, jahr, bundesland) : null,
      };
    }),
  );
  return { jahr, pflicht: amJahresende.length >= AUSGLEICH_PFLICHT_AB, beschaeftigte: amJahresende.length, personen };
}
export type AusgleichPerson = Awaited<ReturnType<typeof ausgleichUebersicht>>["personen"][number];

export const ausgleichSchema = z
  .object({
    employeeId: z.uuid(),
    jahr: z.number().int().min(2025).max(2100),
    durchfuehren: z.boolean(),
    grund: z.string().trim().max(300).default(""),
    /** Kein Antrag dagegen, keine Leistungen nach § 42b Abs. 1 Satz 3 Nr. 4 EStG, keine ausländischen Einkünfte (Nr. 6) */
    bestaetigt: z.boolean().default(false),
  })
  .refine((a) => !a.durchfuehren || a.bestaetigt, "Bestätige, dass keiner der genannten Gründe dagegen spricht.")
  .refine((a) => a.durchfuehren || a.grund !== "", "Schreib dazu, warum es keinen Jahresausgleich gibt.");

/** Legt fest, ob die Person den Ausgleich bekommt, und rechnet ihren Entwurf für Dezember neu */
export async function saveAusgleich(actor: string, input: z.input<typeof ausgleichSchema>): Promise<void> {
  const { employeeId, jahr, durchfuehren, grund } = ausgleichSchema.parse(input);
  await withActor(actor, async (tx) => {
    const p = schema.payslips;
    const [fest] = await tx
      .select({ id: p.id })
      .from(p)
      .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
      .where(and(eq(p.employeeId, employeeId), eq(p.year, jahr), eq(p.month, 12), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
    if (fest) throw new LohnError(`Dezember ${jahr} ist festgeschrieben. Korrigiere die Abrechnung, wenn sich am Jahresausgleich etwas ändern soll.`);
    const werte = { durchfuehren, grund, updatedAt: new Date() };
    await tx
      .insert(jahresausgleiche)
      .values({ employeeId, jahr, ...werte })
      .onConflictDoUpdate({ target: [jahresausgleiche.employeeId, jahresausgleiche.jahr], set: werte });
    await entwuerfeNeuRechnen(tx, employeeId, `${jahr}-12-01`);
  });
}
