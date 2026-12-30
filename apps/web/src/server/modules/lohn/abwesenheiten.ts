import { ABWESENHEITSART_KEYS, ABWESENHEITSARTEN, datumText, mitHalbenTagen, monatsname, zeitenOhneLohn } from "@haben/core";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { abwesenheiten } from "../../db/openbuch/abwesenheiten.ts";
import { svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import { type AbwesenheitZeile, fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { LohnError } from "./employees.ts";
import { type EmployeeRow, fehlzeitenVon } from "./lohndaten.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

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
  };
};

async function gesperrtePerson(tx: Tx, id: string): Promise<EmployeeRow> {
  const [person] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (!person) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  return person;
}

const ueberschneidet = (a: { von: string; bis: string | null }, b: { von: string; bis: string | null }) =>
  a.von <= (b.bis ?? "9999-12-31") && b.von <= (a.bis ?? "9999-12-31");
const krankheit = (art: Eingabe["art"]) => art === "krank" || art === "krank_ohne_lohn";
/** Krank im Urlaub geht, dann zählt das Attest; in der Elternzeit mit Teilzeit gibt es alles andere auch */
const vertraeglich = (a: Pick<Eingabe, "art" | "arbeitet">, b: Pick<Eingabe, "art" | "arbeitet">) =>
  a.arbeitet || b.arbeitet ? a.art !== b.art : (a.art === "urlaub" && krankheit(b.art)) || (b.art === "urlaub" && krankheit(a.art));

function pruefe(a: Omit<Eingabe, "id">, id: string | null, person: EmployeeRow, bisher: readonly AbwesenheitZeile[]): void {
  if (a.von < person.eintritt || (person.austritt && a.von > person.austritt)) throw new LohnError("Der erste Tag liegt außerhalb der Beschäftigung.");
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

type Anlass = { abwesenheitId: string; art: (typeof svAnlaesse.$inferSelect)["art"]; von: string; bis: string | null };
const schluessel = (a: Anlass) => [a.abwesenheitId, a.art, a.von, a.bis].join("|");

/** Trägt die Zeiten ohne Lohn als Anlässe ein, `ohne` lässt eine Abwesenheit weg, und gibt den ersten Tag zurück, der sich ändert; null, wenn alles bleibt */
async function gleicheAnlaesseAb(tx: Tx, person: EmployeeRow, ohne: string | null): Promise<string | null> {
  const zeilen = ((await ladeAbwesenheiten(tx, [person.id])).get(person.id) ?? []).filter((z) => z.id !== ohne);
  const fortzahlung = fortzahlungVon(zeilen, person);
  const soll = zeilen.flatMap((z) =>
    zeitenOhneLohn(
      z,
      fortzahlung.find((f) => f.id === z.id),
      person.art !== "ggf",
    ).map((zeit): Anlass => ({ abwesenheitId: z.id, ...zeit })),
  );
  const alle = await tx.select().from(svAnlaesse).where(eq(svAnlaesse.employeeId, person.id)).orderBy(asc(svAnlaesse.von));
  const ist = alle.flatMap((a) => (a.abwesenheitId ? [{ ...a, abwesenheitId: a.abwesenheitId }] : []));
  const weg = ist.filter((a) => !soll.some((s) => schluessel(s) === schluessel(a)));
  const neu = soll.filter((s) => !ist.some((a) => schluessel(s) === schluessel(a)));
  const fremd = alle.find((a) => a.abwesenheitId === null && ["leistung", "elternzeit", "unbezahlt"].includes(a.art) && neu.some((n) => ueberschneidet(n, a)));
  if (fremd) {
    throw new LohnError(
      `Im SV-Meldeportal steht für diese Zeit schon ein Anlass ab ${datumText(fremd.von)}. Lösch ihn dort; aus der Abwesenheit trägt OpenBuch ihn selbst ein.`,
    );
  }
  for (const a of weg) await tx.delete(svAnlaesse).where(eq(svAnlaesse.id, a.id));
  if (neu.length > 0) await tx.insert(svAnlaesse).values(neu.map((n) => ({ ...n, employeeId: person.id, angaben: {} })));
  return [...weg, ...neu].map((a) => a.von).sort()[0] ?? null;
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

async function folgen(tx: Tx, person: EmployeeRow, frueher: Awaited<ReturnType<typeof fehlzeitenVon>>, ohne: string | null = null): Promise<string[]> {
  const ab = await gleicheAnlaesseAb(tx, person, ohne);
  if (ab === null) return [];
  await entwuerfeNeuRechnen(tx, person.id, `${ab.slice(0, 7)}-01`, frueher).catch((error: unknown) => {
    if (error instanceof LohnError)
      throw new LohnError(`Ein Entwurf der Abrechnung lässt sich damit nicht rechnen. ${error.message} Lösch den Entwurf zuerst.`);
    throw error;
  });
  return festAb(tx, person.id, ab);
}

export async function saveAbwesenheit(actor: string, input: z.input<typeof abwesenheitSchema>): Promise<AbwesenheitGespeichert> {
  const eingabe = abwesenheitSchema.parse(input);
  const { id } = eingabe;
  const werte = bereinigt(eingabe);
  return withActor(actor, async (tx) => {
    const person = await gesperrtePerson(tx, werte.employeeId);
    pruefe(werte, id, person, (await ladeAbwesenheiten(tx, [person.id])).get(person.id) ?? []);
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
    const frueher = await fehlzeitenVon(tx, employeeId);
    // Erst die Folgen ohne sie, dann die Zeile selbst: Sonst nähme sie ihre Anlässe schon mit
    const zuKorrigieren = await folgen(tx, person, frueher, id);
    await tx.delete(abwesenheiten).where(eq(abwesenheiten.id, id));
    return { id: null, zuKorrigieren };
  });
}
