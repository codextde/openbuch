import { addDays, AKTE_ART_KEYS, AKTE_ARTEN, type AkteAngaben, type AkteArt, datumText, germanDay, laengsteAufbewahrung } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { removeFiles } from "../../datei-entfernen.ts";
import { gepruefteDateiAblegen, type HochgeladeneDatei, pdfOderBildPruefen } from "../../datei-pruefen.ts";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { personalakte, personalakteVermerke } from "../../db/openbuch/personalakte.ts";
import { loadLohnbetrieb } from "../lohn/index.ts";
import { pruefungVon, zeitAlsTag } from "./dokumente.ts";
import { fehler } from "./fehler.ts";

/*
 * Dokumente ablegen, umbenennen, in den Papierkorb legen und endgültig löschen. Endgültig geht nach der Aufbewahrungsfrist,
 * davor nur für eine falsche Datei in den ersten 30 Tagen. Von selbst löscht OpenBuch nichts.
 */

export const FALSCHE_DATEI_TAGE = 30;

const art = z.enum(AKTE_ART_KEYS as [AkteArt, ...AkteArt[]], { error: "Wähl eine Dokumentart." });
const FORM = { tag: /^\d{4}-\d{2}-\d{2}$/, monat: /^\d{4}-\d{2}$/, jahr: /^\d{4}$/ } as const;
const FEHLT = { tag: "Trag das Datum ein.", monat: "Wähl den Monat.", jahr: "Trag das Jahr ein." } as const;

const angabenSchema = z.object({ art, bezeichnung: z.string().trim().max(200).default(""), zeit: z.string().trim() }).superRefine((a, ctx) => {
  const { zeit } = AKTE_ARTEN[a.art];
  if (!FORM[zeit].test(a.zeit) || !z.iso.date().safeParse(zeitAlsTag(a.zeit)).success) ctx.addIssue({ code: "custom", path: ["zeit"], message: FEHLT[zeit] });
  if (a.art === "sonstiges" && a.bezeichnung === "") ctx.addIssue({ code: "custom", path: ["bezeichnung"], message: "Sag kurz, was es ist." });
});

export const ablegenSchema = z.object({ employeeId: z.uuid(), abwesenheitId: z.uuid().nullable().default(null) }).and(angabenSchema);
export const aendernSchema = z
  .object({
    id: z.uuid(),
    /** Warum Art oder Zeit falsch war; ohne Grund gilt die Aufbewahrung von vorher weiter, wenn sie länger ist */
    grund: z.string().trim().max(200).default(""),
  })
  .and(angabenSchema);

async function person(tx: Tx, id: string) {
  const [p] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (!p) throw fehler("Den Mitarbeiter gibt es nicht.");
  return p;
}

export async function dokumentAblegen(actor: string, input: z.input<typeof ablegenSchema>, datei: HochgeladeneDatei): Promise<string> {
  const { employeeId, ...werte } = ablegenSchema.parse(input);
  const geprueft = pdfOderBildPruefen(datei, { art: "Dokument", typen: ["pdf", "jpeg", "png", "webp", "heic"], fehler });
  return withActor(actor, async (tx) => {
    await person(tx, employeeId);
    const [gleich] = await tx
      .select({ art: personalakte.art, weg: personalakte.papierkorbAt })
      .from(personalakte)
      .where(and(eq(personalakte.employeeId, employeeId), eq(personalakte.sha256, geprueft.sha256)));
    if (gleich) throw fehler(`${geprueft.filename} liegt schon ${gleich.weg ? "im Papierkorb" : "in der Akte"}, als „${AKTE_ARTEN[gleich.art].label}“.`);
    const abgelegt = await gepruefteDateiAblegen(tx, datei, geprueft);
    const [neu] = await tx
      .insert(personalakte)
      .values({ employeeId, ...werte, ...abgelegt })
      .returning({ id: personalakte.id });
    return neu!.id;
  });
}

async function gesperrt(tx: Tx, id: string) {
  const [d] = await tx.select().from(personalakte).where(eq(personalakte.id, id)).for("update");
  if (!d) throw fehler("Das Dokument gibt es nicht mehr.");
  return d;
}

export async function dokumentAendern(actor: string, input: z.input<typeof aendernSchema>): Promise<void> {
  const { id, grund, ...werte } = aendernSchema.parse(input);
  await withActor(actor, async (tx) => {
    const d = await gesperrt(tx, id);
    if (d.papierkorbAt) throw fehler("Im Papierkorb lässt sich nichts ändern. Stell das Dokument zuerst wieder her.");
    if (d.art === werte.art && d.zeit === werte.zeit) {
      await tx.update(personalakte).set({ bezeichnung: werte.bezeichnung }).where(eq(personalakte.id, id));
      return;
    }
    if (grund !== "" && grund.length < 3) throw fehler("Nenn den Grund, etwa „war eine Abmahnung“.");
    const vorher: AkteAngaben = { art: d.art, zeit: d.zeit };
    const fruehereAngaben = grund ? [] : [...d.fruehereAngaben.filter((f) => f.art !== vorher.art || f.zeit !== vorher.zeit), vorher];
    await tx
      .update(personalakte)
      .set({ ...werte, fruehereAngaben, aenderungGrund: grund })
      .where(eq(personalakte.id, id));
  });
}

export async function inPapierkorb(actor: string, ids: readonly string[]): Promise<void> {
  await withActor(actor, async (tx) => {
    for (const id of ids) {
      const d = await gesperrt(tx, id);
      if (!d.papierkorbAt) await tx.update(personalakte).set({ papierkorbAt: new Date() }).where(eq(personalakte.id, id));
    }
  });
}

export async function wiederherstellen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await gesperrt(tx, id);
    await tx.update(personalakte).set({ papierkorbAt: null, papierkorbGrund: "" }).where(eq(personalakte.id, id));
  });
}

export const loeschenSchema = z.object({ id: z.uuid(), grund: z.string().trim().max(200).default("") });

/** Löscht ein Dokument aus dem Papierkorb samt Datei; Art, Name und Grund bleiben im Audit-Log */
export async function endgueltigLoeschen(actor: string, input: z.input<typeof loeschenSchema>, heute: string): Promise<void> {
  const { id, grund } = loeschenSchema.parse(input);
  const sha256 = await withActor(actor, async (tx) => {
    const d = await gesperrt(tx, id);
    if (!d.papierkorbAt) throw fehler("Leg das Dokument zuerst in den Papierkorb.");
    const { austritt } = await person(tx, d.employeeId);
    const { bis, grund: warum } = laengsteAufbewahrung(
      { art: d.art, zeit: d.zeit, fruehere: d.fruehereAngaben, austritt },
      pruefungVon(await loadLohnbetrieb(tx)),
    );
    if (bis === null || bis >= heute) {
      if (addDays(germanDay(d.createdAt), FALSCHE_DATEI_TAGE) < heute) {
        throw fehler(bis ? `Das Dokument bleibt bis ${datumText(bis)}. ${warum}` : `Das Dokument muss noch bleiben. ${warum}`);
      }
      if (grund.length < 3) throw fehler("Die Aufbewahrungsfrist läuft noch. Nenn den Grund, etwa „falsche Person“.");
    }
    if (grund) await tx.update(personalakte).set({ papierkorbGrund: grund }).where(eq(personalakte.id, id));
    await tx.delete(personalakte).where(eq(personalakte.id, id));
    return d.sha256;
  });
  await removeFiles([sha256]);
}

// ------------------------------------------------------------------ Fehlt bewusst

export const vermerkSchema = z.object({
  employeeId: z.uuid(),
  art,
  notiz: z.string().trim().min(3, "Sag kurz, wo das Dokument liegt oder warum es fehlt.").max(200),
});

export async function fehltBewusst(actor: string, input: z.input<typeof vermerkSchema>): Promise<void> {
  const { employeeId, art: welche, notiz } = vermerkSchema.parse(input);
  await withActor(actor, async (tx) => {
    await person(tx, employeeId);
    await tx
      .insert(personalakteVermerke)
      .values({ employeeId, art: welche, notiz })
      .onConflictDoUpdate({ target: [personalakteVermerke.employeeId, personalakteVermerke.art], set: { notiz } });
  });
}

export async function vermerkEntfernen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(personalakteVermerke).where(eq(personalakteVermerke.id, id)));
}
