import { type KassenAnlass, kassenMeldepflichten } from "@haben/core";
import { and, asc, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkassen, ladenkasseMitteilungen, ladenkasseTse } from "../../db/openbuch/ladenkasse.ts";
import type { Frist } from "./fristen.ts";

const TITEL: Record<KassenAnlass, (kasse: string) => string> = {
  inbetriebnahme: (kasse) => `Kasse „${kasse}“ beim Finanzamt melden`,
  aenderung: (kasse) => `Neue TSE der Kasse „${kasse}“ beim Finanzamt melden`,
  ausserbetriebnahme: (kasse) => `Ende der Kasse „${kasse}“ beim Finanzamt melden`,
};

/**
 * Fristen der Ladenkasse: die Mitteilung nach § 146a Abs. 4 AO innerhalb eines Monats und das Ende des Zertifikats einer
 * TSE, mit der noch eine Kasse signiert. Ohne echte Kasse gibt es keine.
 */
export async function kassenFristen(heute: string, bis: string): Promise<Frist[]> {
  const rows = await db
    .select({ kasse: ladenkassen, tse: ladenkasseTse })
    .from(ladenkassen)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), isNotNull(ladenkassen.inBetriebAm)))
    .orderBy(asc(ladenkassen.createdAt));
  if (rows.length === 0) return [];
  const mitteilungen = await db.select().from(ladenkasseMitteilungen).orderBy(asc(ladenkasseMitteilungen.createdAt));
  const meldungen = rows.flatMap(({ kasse, tse }) => {
    const mitgeteilt = mitteilungen
      .filter((m) => m.kasseId === kasse.id)
      .map(({ anlass, angaben }) => ({ anlass, tseSeriennummer: angaben.find((a) => a.label === "Seriennummer der TSE")?.wert ?? null }));
    return kassenMeldepflichten({ ...kasse, tse, mitgeteilt }, heute).map(
      ({ anlass, frist }): Frist => ({
        id: `kasse-${kasse.id}-${anlass}-${frist}`,
        art: "kasse",
        datum: frist,
        titel: TITEL[anlass](kasse.name),
        detail: "Du schickst die Mitteilung in Mein ELSTER. Die Angaben dafür stehen unter Ladenkasse, für das Finanzamt.",
        status: "offen",
        link: "/ladenkasse/finanzamt",
      }),
    );
  });
  const ablaufend = await db
    .selectDistinct({ id: ladenkasseTse.id, name: ladenkasseTse.name, bis: ladenkasseTse.zertifikatBis })
    .from(ladenkasseTse)
    .innerJoin(ladenkassen, and(eq(ladenkassen.tseId, ladenkasseTse.id), isNull(ladenkassen.ausserBetriebAm)))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), lte(ladenkasseTse.zertifikatBis, bis)));
  const zertifikate = ablaufend.map(
    ({ id, name, bis: datum }): Frist => ({
      id: `tse-${id}-${datum}`,
      art: "zugang",
      datum: datum!,
      titel: `Zertifikat der TSE „${name}“ läuft ab`,
      detail: "Danach signiert sie nicht mehr. Richte vorher eine neue TSE ein und wechsle die Kasse dorthin.",
      status: "offen",
      link: "/ladenkasse/einrichten",
      stufen: [90, 30, 7],
    }),
  );
  return [...meldungen, ...zertifikate];
}
