import { ABWESENHEITSARTEN, datumText, type Eau, EAU_ANTWORTEN, type EauAntwort, type EauStand, eauStand } from "@haben/core";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { abwesenheiten, krankmeldungen } from "../../db/openbuch/abwesenheiten.ts";
import type { AbwesenheitZeile } from "./abwesenheit-daten.ts";
import { LohnError } from "./employees.ts";

/* Krankmeldungen: Antworten der Krankenkasse festhalten und sagen, was als Nächstes zu tun ist (docs/lohn-krankmeldung.md) */

export type Krankmeldung = Eau & { id: string; notiz: string };

/** Antworten je Abwesenheit, die älteste zuerst */
export async function ladeKrankmeldungen(q: Db | Tx, ids: readonly string[]): Promise<Map<string, Krankmeldung[]>> {
  const zeilen =
    ids.length === 0
      ? []
      : await q
          .select()
          .from(krankmeldungen)
          .where(inArray(krankmeldungen.abwesenheitId, [...ids]))
          .orderBy(asc(krankmeldungen.am), asc(krankmeldungen.createdAt));
  return new Map(ids.map((id) => [id, zeilen.filter((z) => z.abwesenheitId === id).map(({ abwesenheitId: _, createdAt: __, ...z }) => z)]));
}

export const krankmeldungSchema = z
  .object({
    abwesenheitId: z.uuid(),
    antwort: z.enum(Object.keys(EAU_ANTWORTEN) as [EauAntwort, ...EauAntwort[]]),
    am: z.iso.date("Trag den Tag ein."),
    von: z.iso.date().nullable().default(null),
    bis: z.iso.date().nullable().default(null),
    notiz: z.string().trim().max(200).default(""),
  })
  .transform((k) => (k.antwort === "da" || k.antwort === "papier" ? k : { ...k, von: null, bis: null }))
  .refine(
    (k) => (k.antwort !== "da" && k.antwort !== "papier") || (k.von !== null && k.bis !== null),
    "Trag ein, von wann bis wann die Person krankgeschrieben ist.",
  )
  .refine((k) => k.von === null || k.bis === null || k.von <= k.bis, "Das Ende liegt vor dem Beginn.");

const KRANK: readonly string[] = ["krank", "krank_ohne_lohn"];

export async function saveKrankmeldung(actor: string, input: z.input<typeof krankmeldungSchema>, heute: string): Promise<void> {
  const k = krankmeldungSchema.parse(input);
  if (k.am > heute) throw new LohnError("Der Tag liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    const [a] = await tx.select({ art: abwesenheiten.art }).from(abwesenheiten).where(eq(abwesenheiten.id, k.abwesenheitId)).for("update");
    if (!a || !KRANK.includes(a.art)) throw new LohnError("Die Krankheit gibt es nicht mehr.");
    await tx.insert(krankmeldungen).values(k);
  });
}

export async function loescheKrankmeldung(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(krankmeldungen).where(eq(krankmeldungen.id, id)));
}

/** Was mit der Krankmeldung zu tun ist, in einem Satz; null, solange nichts ansteht */
export function krankmeldungAufgabe(s: EauStand, heute: string, privat: boolean): string | null {
  switch (s.stand) {
    case "faellig":
      return privat ? "Lass dir die Krankmeldung auf Papier geben." : "Die Krankmeldung lässt sich jetzt abfragen.";
    case "zwischenbescheid":
      return s.bis <= heute ? "Die Krankenkasse wollte sich bis jetzt melden. Frag die Krankmeldung noch einmal ab." : null;
    case "fehlt":
      return "Die Krankenkasse kennt keine Krankmeldung. Frag die Person danach.";
    case "da":
      return s.naechsteAbfrage && s.naechsteAbfrage <= heute ? `Ab ${datumText(s.offenAb!)} fehlt die Folgebescheinigung.` : null;
    default:
      return null;
  }
}

/** Offene Krankmeldungen der letzten Zeit für „Zu erledigen“; `zeilen` sind die Abwesenheiten einer Person */
export function offeneKrankmeldungen(
  zeilen: readonly AbwesenheitZeile[],
  antworten: ReadonlyMap<string, Krankmeldung[]>,
  o: { name: string; attestAbTag: number; ab: string; heute: string; privat: boolean },
): { abwesenheitId: string; text: string }[] {
  return zeilen
    .filter((z) => KRANK.includes(z.art) && z.von <= o.heute && (z.bis === null || z.bis >= o.ab))
    .flatMap((z) => {
      const text = krankmeldungAufgabe(eauStand(z, antworten.get(z.id) ?? [], o.attestAbTag, o.heute), o.heute, o.privat);
      return text ? [{ abwesenheitId: z.id, text: `${o.name}: ${ABWESENHEITSARTEN[z.art].label} seit ${datumText(z.von)}. ${text}` }] : [];
    });
}

export async function krankmeldungenVon(abwesenheitId: string): Promise<Krankmeldung[]> {
  return (await ladeKrankmeldungen(db, [abwesenheitId])).get(abwesenheitId)!;
}
