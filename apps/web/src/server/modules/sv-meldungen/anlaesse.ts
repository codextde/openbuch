import { type AnlassArt, type Fehlzeit, monatsgrenzen, type SvAnlass } from "@haben/core";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { svAnlaesse, svVerzichte } from "../../db/openbuch/sv-meldungen.ts";
import { entwuerfeNeuRechnen, fehlzeitenVon, LohnError } from "../lohn/index.ts";
import { SvMeldungError } from "./fehler.ts";

/*
 * Anlässe, die der Nutzer einträgt: Krankengeld und andere Leistungen, Elternzeit, Dienst, unbezahlt frei, Wechsel des
 * Abrechnungsprogramms und Entsendung. Aus ihnen und den Stammdaten bildet @haben/core die Meldungen.
 */

const ARTEN = ["leistung", "elternzeit", "dienst", "unbezahlt", "systemwechsel", "a1"] as const satisfies readonly AnlassArt[];
const text = z.string().trim().max(200).default("");

export const anlassSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    employeeId: z.uuid(),
    art: z.enum(ARTEN),
    von: z.iso.date("Der erste Tag fehlt."),
    bis: z.iso.date().nullable().default(null),
    arbeitet: z.boolean().default(false),
    staat: text,
    stelle: text,
    anschrift: text,
  })
  .refine((a) => a.bis === null || a.bis >= a.von, "Der letzte Tag liegt vor dem ersten.")
  .refine((a) => a.art !== "a1" || (a.bis !== null && a.staat !== ""), "Für die A1-Bescheinigung fehlen Staat oder letzter Tag.");

/** Mit `abwesenheitId` folgt der Anlass aus einer Abwesenheit, mit `endeId` aus dem Ende des Lohns (ende.ts); er ist nur dort zu ändern */
export type SvAnlassZeile = SvAnlass & { employeeId: string; abwesenheitId: string | null; endeId: string | null };

export async function listAnlaesse(q: Db | Tx = db): Promise<SvAnlassZeile[]> {
  return q
    .select({
      id: svAnlaesse.id,
      employeeId: svAnlaesse.employeeId,
      art: svAnlaesse.art,
      von: svAnlaesse.von,
      bis: svAnlaesse.bis,
      angaben: svAnlaesse.angaben,
      abwesenheitId: svAnlaesse.abwesenheitId,
      endeId: svAnlaesse.endeId,
    })
    .from(svAnlaesse)
    .orderBy(asc(svAnlaesse.von), asc(svAnlaesse.createdAt));
}

/** Abgeleitete Anlässe gehören zu ihrer Quelle */
function nurEigene(a: { abwesenheitId: string | null; endeId: string | null } | undefined): void {
  if (a?.abwesenheitId) throw new SvMeldungError("Dieser Anlass kommt aus den Abwesenheiten. Ändere ihn dort.");
  if (a?.endeId) throw new SvMeldungError("Dieser Anlass kommt aus „Lohn beenden oder umziehen“. Ändere ihn dort.");
}

/** Angaben, die zur Art gehören */
function angabenVon(a: z.output<typeof anlassSchema>): SvAnlass["angaben"] {
  if (a.art === "a1") return { staat: a.staat, stelle: a.stelle, anschrift: a.anschrift };
  return a.art === "elternzeit" && a.arbeitet ? { arbeitet: true } : {};
}

/** Rechnet die Entwürfe ab dem frühesten Tag neu: Lohn und Sozialversicherungstage hängen an den Zeiten ohne Lohn */
async function entwuerfeNachAnlass(tx: Tx, employeeId: string, tage: readonly string[], frueher: readonly Fehlzeit[]): Promise<void> {
  const ab = [...tage].sort()[0]!;
  await entwuerfeNeuRechnen(tx, employeeId, `${ab.slice(0, 7)}-01`, frueher).catch((error: unknown) => {
    if (error instanceof LohnError)
      throw new SvMeldungError(`Ein Entwurf der Abrechnung lässt sich damit nicht rechnen. ${error.message} Lösch den Entwurf zuerst.`);
    throw error;
  });
}

export async function saveAnlass(actor: string, input: z.input<typeof anlassSchema>): Promise<string> {
  const a = anlassSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [person] = await tx
      .select({ eintritt: schema.employees.eintritt, austritt: schema.employees.austritt })
      .from(schema.employees)
      .where(eq(schema.employees.id, a.employeeId))
      .for("update");
    if (!person) throw new SvMeldungError("Den Mitarbeiter gibt es nicht.");
    if (a.von < person.eintritt || (person.austritt && a.von > person.austritt)) throw new SvMeldungError("Der erste Tag liegt außerhalb der Beschäftigung.");
    // Beim Wechsel des Programms zählt nur ein Monatserster: Ein Monat wird in einem Programm abgerechnet
    if (a.art === "systemwechsel" && !a.von.endsWith("-01")) throw new SvMeldungError("Der Wechsel des Programms beginnt am Ersten eines Monats.");
    const werte = { art: a.art, von: a.von, bis: a.art === "systemwechsel" ? null : a.bis, angaben: angabenVon(a) };
    const doppelt = (await listAnlaesse(tx)).find(
      (x) =>
        x.employeeId === a.employeeId && x.id !== a.id && x.art === werte.art && x.von <= (werte.bis ?? "9999-12-31") && (x.bis ?? "9999-12-31") >= werte.von,
    );
    if (doppelt && a.art !== "a1") throw new SvMeldungError("Für diese Zeit ist der Anlass schon eingetragen.");
    const frueher = await fehlzeitenVon(tx, a.employeeId);
    if (a.id === null) {
      const [neu] = await tx
        .insert(svAnlaesse)
        .values({ employeeId: a.employeeId, ...werte })
        .returning({ id: svAnlaesse.id });
      await entwuerfeNachAnlass(tx, a.employeeId, [a.von], frueher);
      return neu!.id;
    }
    const [vorher] = await tx.select().from(svAnlaesse).where(eq(svAnlaesse.id, a.id));
    nurEigene(vorher);
    const [zeile] = await tx
      .update(svAnlaesse)
      .set({ ...werte, updatedAt: new Date() })
      .where(and(eq(svAnlaesse.id, a.id), eq(svAnlaesse.employeeId, a.employeeId)))
      .returning({ id: svAnlaesse.id });
    if (!vorher || !zeile) throw new SvMeldungError("Diesen Anlass gibt es nicht mehr.");
    await entwuerfeNachAnlass(tx, a.employeeId, [vorher.von, a.von], frueher);
    return zeile.id;
  });
}

export async function loescheAnlass(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [vorher] = await tx.select().from(svAnlaesse).where(eq(svAnlaesse.id, id));
    if (!vorher) throw new SvMeldungError("Diesen Anlass gibt es nicht mehr.");
    nurEigene(vorher);
    const frueher = await fehlzeitenVon(tx, vorher.employeeId);
    await tx.delete(svAnlaesse).where(eq(svAnlaesse.id, id));
    await entwuerfeNachAnlass(tx, vorher.employeeId, [vorher.von], frueher);
  });
}

/** Berührt der Anlass den Monat? */
export function imAnlassMonat(a: Pick<SvAnlass, "von" | "bis">, jahr: number, monat: number): boolean {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  return a.von <= letzter && (a.bis === null || a.bis >= erster);
}

// ------------------------------------------------------------------ Bewusst nicht abgegeben

export type Verzicht = typeof svVerzichte.$inferSelect;

export const verzichtSchema = z.object({ gegenstand: z.string().trim().min(1).max(200), grund: z.string().trim().min(3, "Nenn den Grund.").max(500) });

/** Gültige Verzichte je Gegenstand, der letzte zählt */
export async function listVerzichte(q: Db | Tx = db): Promise<Map<string, Verzicht>> {
  const zeilen = await q.select().from(svVerzichte).orderBy(asc(svVerzichte.createdAt), asc(svVerzichte.id));
  const zurueckgenommen = new Set(zeilen.map((z) => z.revokesId));
  return new Map(zeilen.filter((z) => !z.revokesId && !zurueckgenommen.has(z.id)).map((z) => [z.gegenstand, z]));
}

export async function verzichtSpeichern(tx: Tx, zeile: { gegenstand: string; titel: string; grund: string }, heute: string): Promise<void> {
  if ((await listVerzichte(tx)).has(zeile.gegenstand)) throw new SvMeldungError("Das ist schon als nicht nötig vermerkt.");
  await tx.insert(svVerzichte).values({ ...zeile, datum: heute });
}

export async function verzichtZuruecknehmen(actor: string, id: string, heute: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const v = [...(await listVerzichte(tx)).values()].find((x) => x.id === id);
    if (!v) throw new SvMeldungError("Der Vermerk ist schon zurückgenommen.");
    await tx.insert(svVerzichte).values({ gegenstand: v.gegenstand, titel: v.titel, grund: "", datum: heute, revokesId: id });
  });
}
