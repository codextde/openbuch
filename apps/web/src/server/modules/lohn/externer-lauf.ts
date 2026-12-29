import { monatsname } from "@haben/core";
import { and, desc, eq, notExists } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { lohnbuchungen, lohnbuchungStornos } from "../../db/openbuch/lohnbuero.ts";
import type { Pruefpunkt } from "./monatspruefung.ts";

/** Hat ein Lohnbüro den Monat schon abgerechnet (docs/lohnbuero.md)? Beides geht nebeneinander, aber nicht für dieselbe Person */
export async function externerLauf(year: number, month: number): Promise<Pruefpunkt[]> {
  const s = lohnbuchungStornos;
  const [lauf] = await db
    .select({ id: lohnbuchungen.id })
    .from(lohnbuchungen)
    .where(
      and(
        eq(lohnbuchungen.monat, `${year}-${String(month).padStart(2, "0")}-01`),
        notExists(db.select({ id: s.id }).from(s).where(eq(s.lohnbuchungId, lohnbuchungen.id))),
      ),
    )
    .orderBy(desc(lohnbuchungen.angelegtAt))
    .limit(1);
  if (!lauf) return [];
  return [
    {
      schwere: "auffaellig",
      wer: "",
      text: `Für ${monatsname(year, month)} ist schon Lohn aus einem Lohnbüro gebucht. Rechne hier nur ab, wen das Büro nicht abrechnet, sonst zählt der Lohn doppelt.`,
      link: `/lohn/buchungen/${lauf.id}`,
    },
  ];
}
