import { ABWESENHEITSART_KEYS, ABWESENHEITSARTEN, datumText, type Fehlzeit, kalenderjahr, mitHalbenTagen, monatsname } from "@haben/core";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { abwesenheiten, erstattungsantraege } from "../../db/openbuch/abwesenheiten.ts";
import { angabenDerArt, angabenSchema, pruefePhasen } from "./abwesenheit-angaben.ts";
import { anlaesseAngleichen, ueberschneidet } from "./abwesenheit-anlaesse.ts";
import { type AbwesenheitZeile, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { LohnError } from "./employees.ts";
import { fehlzeitenVon } from "./fehlzeiten.ts";
import type { EmployeeRow } from "./lohndaten.ts";

/*
 * Abwesenheiten eintragen, ändern und löschen. Zeiten ohne Lohn, etwa ab dem 43. Tag einer Krankheit, stehen danach als Anlass
 * im SV-Meldeportal; daraus folgen Teilmonat, Sozialversicherungstage und Meldungen (sv-meldungen/anlaesse.ts).
 */

export const abwesenheitSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    employeeId: z.uuid(),
    art: z.enum(ABWESENHEITSART_KEYS as [(typeof ABWESENHEITSART_KEYS)[number], ...typeof ABWESENHEITSART_KEYS]),
    von: z.iso.date("Der erste Tag fehlt."),
    bis: z.iso.date().nullable().default(null),
    halbErster: z.boolean().default(false),
    halbLetzter: z.boolean().default(false),
    bescheinigungAb: z.iso.date().nullable().default(null),
    folgtAuf: z.uuid().nullable().default(null),
    arbeitet: z.boolean().default(false),
    notiz: z.string().trim().max(200).default(""),
    angaben: angabenSchema,
  })
  .refine((a) => a.bis === null || a.bis >= a.von, "Der letzte Tag liegt vor dem ersten.")
  .refine((a) => a.bis !== null || !mitHalbenTagen(a.art), "Der letzte Tag fehlt.")
  .refine((a) => a.bescheinigungAb === null || a.bis === null || a.bescheinigungAb <= a.bis, "Das Attest beginnt nach dem letzten Tag.");

type Eingabe = z.output<typeof abwesenheitSchema>;

/** Nur was zur Art gehört */
const bereinigt = ({ id: _, ...a }: Eingabe) => {
  const krank = a.art === "krank" || a.art === "krank_ohne_lohn";
  const halb = mitHalbenTagen(a.art);
  return {
    ...a,
    halbErster: halb && a.halbErster,
    // Ein einzelner halber Tag steht nur einmal da
    halbLetzter: halb && a.halbLetzter && !(a.halbErster && a.bis === a.von),
    bescheinigungAb: krank ? a.bescheinigungAb : null,
    folgtAuf: a.art === "krank" ? a.folgtAuf : null,
    arbeitet: a.art === "elternzeit" && a.arbeitet,
    angaben: angabenDerArt(a.art, a.arbeitet ? { ...a.angaben, phasen: [] } : a.angaben),
  };
};

async function gesperrtePerson(tx: Tx, id: string): Promise<EmployeeRow> {
  const [person] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (!person) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  return person;
}

const krankheit = (art: Eingabe["art"]) => art === "krank" || art === "krank_ohne_lohn";
/** Krank im Urlaub geht, dann zählt das Attest; in der Elternzeit mit Teilzeit gibt es alles andere auch */
const vertraeglich = (a: Pick<Eingabe, "art" | "arbeitet">, b: Pick<Eingabe, "art" | "arbeitet">) =>
  a.arbeitet || b.arbeitet ? a.art !== b.art : (a.art === "urlaub" && krankheit(b.art)) || (b.art === "urlaub" && krankheit(a.art));

function pruefe(a: Omit<Eingabe, "id">, id: string | null, person: EmployeeRow, bisher: readonly AbwesenheitZeile[]): void {
  if (a.von < person.eintritt || (person.austritt && a.von > person.austritt)) throw new LohnError("Der erste Tag liegt außerhalb der Beschäftigung.");
  pruefePhasen(a);
  const andere = bisher.filter((x) => x.id !== id);
  const doppelt = andere.find((x) => ueberschneidet(a, x) && !vertraeglich(a, x));
  if (doppelt) {
    throw new LohnError(
      krankheit(a.art) && krankheit(doppelt.art)
        ? `Ab ${datumText(doppelt.von)} ist schon Krankheit eingetragen. Trag die zweite ab dem Tag nach der ersten ein; die sechs Wochen laufen dann weiter.`
        : `Für diese Zeit steht schon „${ABWESENHEITSARTEN[doppelt.art].label}“ ab ${datumText(doppelt.von)}.`,
    );
  }
  if (a.folgtAuf && !andere.some((x) => x.id === a.folgtAuf && x.art === "krank" && x.von < a.von)) {
    throw new LohnError("Die frühere Krankheit gibt es nicht oder sie beginnt später.");
  }
}

/** Ein gestellter Antrag auf Erstattung gehört zu seinen Tagen; fiele einer davon weg, stünde seine Forderung ohne Grund in den Büchern */
async function pruefeAntraege(tx: Tx, id: string, neu: Pick<Eingabe, "art" | "von" | "bis">): Promise<void> {
  const t = erstattungsantraege;
  const [vorher] = await tx.select({ art: abwesenheiten.art }).from(abwesenheiten).where(eq(abwesenheiten.id, id));
  const antraege = await tx
    .select()
    .from(t)
    .where(and(eq(t.abwesenheitId, id), isNull(t.zurueckgenommenAm)))
    .orderBy(asc(t.monat));
  const ohne = antraege.find((a) => neu.art !== vorher?.art || neu.von > a.von || (neu.bis !== null && neu.bis < a.bis));
  if (!ohne) return;
  const monat = monatsname(kalenderjahr(ohne.monat), Number(ohne.monat.slice(5, 7)));
  throw new LohnError(
    `Die Erstattung für ${monat} (${datumText(ohne.von)} bis ${datumText(ohne.bis)}) ist beantragt. Nimm den Antrag unter „Erstattungen“ zurück, bevor du diese Tage oder den Grund änderst.`,
  );
}

/** Festgeschriebene Monate ab dem Tag; ihre Abrechnung ändert sich nur mit einer Korrektur */
async function festAb(tx: Tx, employeeId: string, ab: string): Promise<string[]> {
  const p = schema.payslips;
  const zeilen = await tx
    .select({ jahr: p.year, monat: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.year), asc(p.month));
  return zeilen.filter((z) => `${z.jahr}-${String(z.monat).padStart(2, "0")}` >= ab.slice(0, 7)).map((z) => monatsname(z.jahr, z.monat));
}

export interface AbwesenheitGespeichert {
  id: string | null;
  /** Festgeschriebene Monate, in denen sich Tage ohne Lohn geändert haben */
  zuKorrigieren: string[];
}

async function folgen(tx: Tx, person: EmployeeRow, frueher: readonly Fehlzeit[], ohne: string | null = null): Promise<string[]> {
  const ab = await anlaesseAngleichen(tx, person, frueher, ohne);
  return ab === null ? [] : festAb(tx, person.id, ab);
}

export async function saveAbwesenheit(actor: string, input: z.input<typeof abwesenheitSchema>): Promise<AbwesenheitGespeichert> {
  const eingabe = abwesenheitSchema.parse(input);
  const { id } = eingabe;
  const werte = bereinigt(eingabe);
  return withActor(actor, async (tx) => {
    const person = await gesperrtePerson(tx, werte.employeeId);
    pruefe(werte, id, person, (await ladeAbwesenheiten(tx, [person.id])).get(person.id) ?? []);
    if (id !== null) await pruefeAntraege(tx, id, werte);
    const frueher = await fehlzeitenVon(tx, person.id);
    const [zeile] =
      id === null
        ? await tx.insert(abwesenheiten).values(werte).returning({ id: abwesenheiten.id })
        : await tx
            .update(abwesenheiten)
            .set({ ...werte, updatedAt: new Date() })
            .where(and(eq(abwesenheiten.id, id), eq(abwesenheiten.employeeId, person.id)))
            .returning({ id: abwesenheiten.id });
    if (!zeile) throw new LohnError("Diese Abwesenheit gibt es nicht mehr.");
    return { id: zeile.id, zuKorrigieren: await folgen(tx, person, frueher) };
  });
}

export async function loescheAbwesenheit(actor: string, { id, employeeId }: { id: string; employeeId: string }): Promise<AbwesenheitGespeichert> {
  return withActor(actor, async (tx) => {
    const person = await gesperrtePerson(tx, employeeId);
    const [vorher] = await tx
      .select()
      .from(abwesenheiten)
      .where(and(eq(abwesenheiten.id, id), eq(abwesenheiten.employeeId, employeeId)));
    if (!vorher) throw new LohnError("Diese Abwesenheit gibt es nicht mehr.");
    const [antrag] = await tx
      .select({ am: erstattungsantraege.beantragtAm })
      .from(erstattungsantraege)
      .where(eq(erstattungsantraege.abwesenheitId, id))
      .limit(1);
    if (antrag) throw new LohnError(`Zu dieser Abwesenheit gehört der Erstattungsantrag vom ${datumText(antrag.am)}; sie bleibt deshalb stehen. Ändere sie.`);
    const frueher = await fehlzeitenVon(tx, employeeId);
    // Erst die Folgen ohne sie, dann die Zeile selbst: Sonst nähme sie ihre Anlässe schon mit
    const zuKorrigieren = await folgen(tx, person, frueher, id);
    await tx.delete(abwesenheiten).where(eq(abwesenheiten.id, id));
    return { id: null, zuKorrigieren };
  });
}
