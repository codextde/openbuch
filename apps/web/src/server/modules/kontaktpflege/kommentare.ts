import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { type Bezug, type KommentarArt, MAX_KOMMENTAR } from "../../../openbuch/verlauf/arten.ts";
import { genannte } from "../../../openbuch/verlauf/genannt.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { aufgaben, kommentare as k } from "../../db/openbuch/kontaktpflege.ts";
import { UserError } from "../../errors.ts";
import { zugangName } from "../../zugang-name.ts";
import { benachrichtige, erledigeMeldungen, personen } from "../benachrichtigung/index.ts";
import { bezugVon, FELD, kommentarBezugSchema } from "./bezug.ts";

/*
 * Interne Kommentare zu Belegen, Unterlagen und Aufgaben. Kein Kunde und nicht die Steuerberatung sehen sie; Fragen an sie
 * gehen über den Austausch. Ändern kann einen Kommentar nur, wer ihn geschrieben hat; jede Fassung steht im Audit-Log.
 */

const text = z.string().trim().min(1, "Schreib einen Kommentar.").max(MAX_KOMMENTAR, `Höchstens ${MAX_KOMMENTAR} Zeichen.`);
export const kommentarSchema = z.object({ bezug: kommentarBezugSchema, text });
export const kommentarAendernSchema = z.object({ id: z.uuid(), text });

export class KommentarError extends UserError {}
const WEG = "Diesen Kommentar gibt es nicht mehr.";

const spalte = (art: KommentarArt) => k[FELD[art]];

export async function listeKommentare({ art, id }: Bezug<KommentarArt>) {
  const autor = alias(schema.user, "autor");
  return db
    .select({ id: k.id, text: k.text, von: k.erstelltVon, name: zugangName(k.erstelltVon, autor.name), erstelltAt: k.erstelltAt, geaendertAt: k.geaendertAt })
    .from(k)
    .leftJoin(autor, eq(autor.id, k.erstelltVon))
    .where(eq(spalte(art), id))
    .orderBy(asc(k.erstelltAt), asc(k.id));
}
export type Kommentar = Awaited<ReturnType<typeof listeKommentare>>[number];

/** Wer es erfährt: mit @ Genannte, wer hier schon geschrieben hat und wer die Aufgabe hat oder angelegt hat */
async function beteiligte(tx: Tx, { art, id }: Bezug<KommentarArt>, inhalt: string): Promise<string[]> {
  const alle = await personen(tx);
  const frueher = await tx
    .selectDistinct({ id: k.erstelltVon })
    .from(k)
    .where(eq(spalte(art), id));
  const [aufgabe] = art === "aufgabe" ? await tx.select({ an: aufgaben.zustaendig, von: aufgaben.erstelltVon }).from(aufgaben).where(eq(aufgaben.id, id)) : [];
  const ids = new Set([...genannte(inhalt, alle).map((p) => p.id), ...frueher.map((f) => f.id), aufgabe?.an, aufgabe?.von]);
  return alle.filter((p) => ids.has(p.id)).map((p) => p.id);
}

export async function schreibeKommentar(actor: string, eingabe: z.input<typeof kommentarSchema>): Promise<string> {
  const { bezug, text: inhalt } = kommentarSchema.parse(eingabe);
  return withActor(actor, async (tx) => {
    const { titel, pfad } = await bezugVon(bezug, tx);
    const empfaenger = (await beteiligte(tx, bezug, inhalt)).filter((id) => id !== actor);
    const [neu] = await tx
      .insert(k)
      .values({ [FELD[bezug.art]]: bezug.id, text: inhalt, erstelltVon: actor })
      .returning({ id: k.id });
    const [wer] = await tx.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, actor));
    await benachrichtige(tx, empfaenger, {
      art: "kommentar",
      schluessel: `kommentar:${neu!.id}`,
      titel: `${wer?.name ?? "Jemand"} zu ${titel}`,
      text: inhalt,
      pfad,
    });
    return neu!.id;
  });
}

export async function aendereKommentar(actor: string, eingabe: z.input<typeof kommentarAendernSchema>): Promise<void> {
  const { id, text: neu } = kommentarAendernSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    const [alt] = await tx
      .select({ text: k.text })
      .from(k)
      .where(and(eq(k.id, id), eq(k.erstelltVon, actor)))
      .for("update");
    if (!alt) throw new KommentarError(WEG);
    if (alt.text === neu) return;
    await tx.update(k).set({ text: neu, geaendertAt: sql`now()` }).where(eq(k.id, id));
  });
}

/** Eigene löscht jeder, fremde nur ein Inhaber; der letzte Stand bleibt im Änderungsprotokoll */
export async function loescheKommentar(actor: string, id: string, auchFremde: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const weg = await tx
      .delete(k)
      .where(and(eq(k.id, id), auchFremde ? undefined : eq(k.erstelltVon, actor)))
      .returning({ id: k.id });
    if (weg.length === 0) throw new KommentarError(WEG);
    await erledigeMeldungen(tx, [`kommentar:${id}`]);
  });
}
