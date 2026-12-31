import { addDays, AUSLAND_ARTEN, type AuslandArt, datumText, kalenderjahr, kalenderjahrZeitraum, LAENDER, landName, monatsgrenzen } from "@haben/core";
import { and, asc, eq, gte, isNull, lte, ne, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { lohnAusland } from "../../db/openbuch/lohn-ausland.ts";
import { type AuslandZeile, auslandZeilen, grenzeSchweiz } from "./ausland-daten.ts";
import { LohnError } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";

/*
 * Beschäftigte mit Bezug zum Ausland (docs/lohn-ausland.md): Wohnsitz, Freistellung von der Lohnsteuer, Grenzgänger aus der Schweiz und Belgien.
 * Freigestellt oder gemindert wird nur mit der Bescheinigung des Betriebsstättenfinanzamts (R 39b.10 LStR mit H 39b.10 LStH).
 */

const ARTEN = Object.keys(AUSLAND_ARTEN) as [AuslandArt, ...AuslandArt[]];

export const auslandSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    employeeId: z.uuid("Wähl die Person."),
    art: z.enum(ARTEN),
    staat: z.enum(LAENDER, "Wähl das Land."),
    grenzgaenger: z.boolean().default(false),
    von: z.iso.date("Der erste Tag fehlt."),
    bis: z.iso.date().nullable().default(null),
    finanzamt: z.string().trim().max(120).default(""),
    ausgestellt: z.iso.date().nullable().default(null),
    nichtrueckkehrtage: z.number().int().min(0).max(366).default(0),
    tageJeWoche: z.number().int().min(1).max(6).default(5),
    notiz: z.string().trim().max(500).default(""),
  })
  .superRefine((a, ctx) => {
    const falsch = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (a.bis !== null && a.bis < a.von) falsch("bis", "Der letzte Tag liegt vor dem ersten.");
    if (a.art === "wohnsitz" && a.staat === "DE") falsch("staat", "Wer in Deutschland wohnt, braucht keinen Eintrag.");
    if (a.art === "wohnsitz") return;
    if (a.bis === null) return falsch("bis", "Trag ein, bis wann die Bescheinigung gilt.");
    if (a.ausgestellt === null) falsch("ausgestellt", "Trag das Datum der Bescheinigung ein. Ohne Bescheinigung gilt die normale Lohnsteuer.");
    if (a.art === "schweiz") {
      if (a.staat !== "CH") falsch("staat", "Die Grenze von 4,5 % gilt nur mit Wohnsitz in der Schweiz.");
      // Gre-1 und Gre-2 gelten je für ein Kalenderjahr (Einführungsschreiben vom 19.9.1994, Rz 07)
      if (kalenderjahr(a.bis) !== kalenderjahr(a.von))
        falsch("bis", "Die Ansässigkeitsbescheinigung gilt nur für ein Kalenderjahr. Trag für das nächste Jahr die neue ein.");
      return;
    }
    if (!a.finanzamt) falsch("finanzamt", "Trag das Finanzamt ein, das die Bescheinigung ausgestellt hat.");
    if (a.art === "belgien") {
      if (a.staat !== "BE") falsch("staat", "Die Minderung um 8 % gilt nur mit Wohnsitz in Belgien.");
      // Bescheinigungen über Merkmale außerhalb der ELStAM gelten für ein Kalenderjahr (§ 39 Abs. 3 EStG)
      if (kalenderjahr(a.bis) !== kalenderjahr(a.von))
        falsch("bis", "Die Bescheinigung gilt nur für ein Kalenderjahr. Trag für das nächste Jahr die neue ein.");
      return;
    }
    // R 39b.10 Satz 3 LStR
    if (a.bis >= plusDreiJahre(a.von)) falsch("bis", "Eine Freistellungsbescheinigung gilt höchstens drei Jahre.");
  });

const plusDreiJahre = (tag: string) => `${kalenderjahr(tag) + 3}${tag.slice(4)}`;

export async function saveAusland(actor: string, input: z.input<typeof auslandSchema>): Promise<string> {
  const { id, ...a } = auslandSchema.parse(input);
  const werte = { ...a, grenzgaenger: a.art === "schweiz" || (a.art === "dba" && a.grenzgaenger), updatedAt: new Date() };
  return withActor(actor, async (tx) => {
    const [person] = await tx.select().from(schema.employees).where(eq(schema.employees.id, a.employeeId)).for("update");
    if (!person) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const t = lohnAusland;
    const [andere] = await tx
      .select()
      .from(t)
      .where(
        and(
          eq(t.employeeId, a.employeeId),
          ...(id ? [ne(t.id, id)] : []),
          ...(a.bis === null ? [] : [lte(t.von, a.bis)]),
          or(isNull(t.bis), gte(t.bis, a.von)),
        ),
      )
      .limit(1);
    if (andere)
      throw new LohnError(
        `Für diese Zeit gibt es schon einen Eintrag: ${AUSLAND_ARTEN[andere.art]}, ${datumText(andere.von)} bis ${andere.bis ? datumText(andere.bis) : "offen"}. Ändere oder beende ihn zuerst.`,
      );
    if (!id) return (await tx.insert(t).values(werte).returning({ id: t.id }))[0]!.id;
    const [row] = await tx
      .update(t)
      .set(werte)
      .where(and(eq(t.id, id), eq(t.employeeId, a.employeeId)))
      .returning({ id: t.id });
    if (!row) throw new LohnError("Diesen Eintrag gibt es nicht mehr.");
    return row.id;
  });
}

export async function loescheAusland(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(lohnAusland).where(eq(lohnAusland.id, id)));
}

/** Läuft eine Bescheinigung aus, ohne dass die nächste eingetragen ist: der letzte Tag, sonst null */
function auslaufend(z: AuslandZeile, alle: readonly AuslandZeile[], austritt: string | null): string | null {
  if (z.bis === null || z.art === "wohnsitz" || (austritt !== null && austritt <= z.bis)) return null;
  const danach = addDays(z.bis, 1);
  return alle.some((x) => x.employeeId === z.employeeId && x.von <= danach && (x.bis === null || x.bis >= danach)) ? null : z.bis;
}

/** Vor dem Festschreiben: Die Bescheinigung endete, seitdem gilt die normale Lohnsteuer */
export async function auslandPunkte(employees: readonly Employee[], year: number, month: number): Promise<{ employeeId: string; text: string }[]> {
  const zeilen = await auslandZeilen(
    db,
    employees.map((e) => e.id),
  );
  const { erster } = monatsgrenzen(year, month);
  return employees.flatMap((e) => {
    if (e.ausland) return [];
    const letzte = zeilen.findLast((z) => z.employeeId === e.id && z.bis !== null && z.bis < erster);
    const ende = letzte && auslaufend(letzte, zeilen, e.austritt);
    return ende
      ? [{ employeeId: e.id, text: `Die Bescheinigung zum Ausland galt bis ${datumText(ende)}. Dieser Monat ist ohne sie gerechnet, mit normaler Lohnsteuer.` }]
      : [];
  });
}

export async function auslandSeite(heute: string) {
  const [personen, company] = await Promise.all([
    db.select().from(schema.employees).orderBy(asc(schema.employees.nachname), asc(schema.employees.vorname)),
    db.select({ land: schema.company.bundesland }).from(schema.company),
  ]);
  const zeilen = await auslandZeilen(
    db,
    personen.map((p) => p.id),
  );
  const person = (id: string) => personen.find((p) => p.id === id)!;
  return {
    heute,
    land: company[0]?.land ?? null,
    personen: personen
      .filter((p) => p.austritt === null || p.austritt >= kalenderjahrZeitraum(kalenderjahr(heute) - 1).von)
      .map((p) => ({ id: p.id, name: `${p.vorname} ${p.nachname}` })),
    eintraege: zeilen.toReversed().map(({ createdAt: _c, updatedAt: _u, ...z }) => {
      const p = person(z.employeeId);
      const ende = auslaufend(zeilen.find((x) => x.id === z.id)!, zeilen, p.austritt);
      return {
        ...z,
        name: `${p.vorname} ${p.nachname}`,
        geburtsdatum: p.geburtsdatum,
        land: landName(z.staat),
        /** Bescheinigung läuft in den nächsten 60 Tagen aus oder ist es schon, und keine folgt */
        endet: ende !== null && ende <= addDays(heute, 60) ? ende : null,
        grenze: z.art === "schweiz" ? grenzeSchweiz(z, p) : null,
      };
    }),
  };
}
