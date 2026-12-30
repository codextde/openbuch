import {
  type Abwesenheit,
  type AbwesenheitAngaben,
  type Ausfallstunden,
  ausfallstunden,
  entgeltfortzahlung,
  type Fortzahlung,
  kalenderjahr,
  kalenderjahrZeitraum,
  type Urlaubsbuchung,
  type UrlaubskontoEingabe,
  wochenplan,
} from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { abwesenheiten, urlaubBuchungen } from "../../db/openbuch/abwesenheiten.ts";
import { type Employee, type EmployeeRow, ladeLohndaten } from "./lohndaten.ts";
import { ladeFeiertage, loadLohnbetrieb } from "./lohnbetrieb.ts";
import { ladeVortraege } from "./vortraege.ts";

/* Abwesenheiten und Urlaubskonten lesen (docs/lohn-abwesenheiten.md) */

export type AbwesenheitZeile = Abwesenheit & { employeeId: string; notiz: string; angaben: AbwesenheitAngaben };
export type UrlaubBuchung = Omit<typeof urlaubBuchungen.$inferSelect, "createdAt">;

/** Abwesenheiten der Personen, älteste zuerst */
export async function ladeAbwesenheiten(q: Db | Tx, ids: readonly string[]): Promise<Map<string, AbwesenheitZeile[]>> {
  const zeilen =
    ids.length === 0
      ? []
      : await q
          .select()
          .from(abwesenheiten)
          .where(inArray(abwesenheiten.employeeId, [...ids]))
          .orderBy(asc(abwesenheiten.von), asc(abwesenheiten.createdAt));
  return new Map(ids.map((id) => [id, zeilen.filter((z) => z.employeeId === id).map(({ createdAt: _, updatedAt: __, ...z }) => z)]));
}

/** Die sechs Wochen gelten für Arbeitnehmer, nicht für Gesellschafter-Geschäftsführer: Dort steht im Vertrag, wie lange gezahlt wird */
export const fortzahlungVon = (zeilen: readonly Abwesenheit[], e: { eintritt: string; art: string }): Fortzahlung[] =>
  e.art === "ggf"
    ? []
    : entgeltfortzahlung(
        zeilen.filter((z) => z.art === "krank"),
        e.eintritt,
      );

/** Bezahlte Stunden ohne Arbeit im Monat; leer ohne Stundenlohn, dort steckt alles im Gehalt */
export async function ausfallImMonat(q: Db | Tx, personen: readonly Employee[], jahr: number, monat: number): Promise<Map<string, Ausfallstunden>> {
  const mitStunden = personen.filter((e) => e.stundenlohn !== null && e.art !== "ggf");
  if (mitStunden.length === 0) return new Map();
  const [alle, feiertage] = [
    await ladeAbwesenheiten(
      q,
      mitStunden.map((e) => e.id),
    ),
    (await ladeFeiertage(q))(jahr),
  ];
  return new Map(
    mitStunden.map((e) => {
      const zeilen = alle.get(e.id) ?? [];
      return [
        e.id,
        ausfallstunden({
          jahr,
          monat,
          eintritt: e.eintritt,
          austritt: e.austritt,
          arbeitszeit: e.arbeitszeit,
          feiertage: e.arbeitetFeiertags ? new Map() : feiertage,
          abwesenheiten: zeilen,
          fortzahlung: fortzahlungVon(zeilen, e),
        }),
      ];
    }),
  );
}

export interface Urlaubsdaten {
  eingabe: UrlaubskontoEingabe;
  buchungen: UrlaubBuchung[];
  abwesenheiten: AbwesenheitZeile[];
  /** Resturlaub und genommene Tage aus dem bisherigen Programm (docs/lohn-umstieg.md) */
  vortragJahr: number | null;
}

/** Was für das Urlaubskonto der Personen nötig ist; `jahr` ist das laufende */
export async function ladeUrlaubsdaten(q: Db | Tx, personen: readonly EmployeeRow[], jahr: number): Promise<Map<string, Urlaubsdaten>> {
  const ids = personen.map((e) => e.id);
  if (ids.length === 0) return new Map();
  const lohndaten = await ladeLohndaten(q, ids);
  const alle = await ladeAbwesenheiten(q, ids);
  const buchungen = await q
    .select()
    .from(urlaubBuchungen)
    .where(inArray(urlaubBuchungen.employeeId, ids))
    .orderBy(asc(urlaubBuchungen.datum), asc(urlaubBuchungen.createdAt));
  const vortraege = (await ladeVortraege(q, ids)).filter(
    (v) => v.art === "system" && (v.werte.resturlaub !== undefined || v.werte.urlaubGenommen !== undefined),
  );
  const [feiertage, { urlaubsverfall }] = [await ladeFeiertage(q), await loadLohnbetrieb(q)];
  return new Map(
    personen.map((e) => {
      const eigene = buchungen.filter((b) => b.employeeId === e.id).map(({ createdAt: _, ...b }) => b);
      const zeilen = alle.get(e.id) ?? [];
      const vortrag = vortraege.find((v) => v.employeeId === e.id);
      const beginn = vortrag ? kalenderjahrZeitraum(vortrag.jahr).von : "";
      const ausVortrag: Urlaubsbuchung[] = vortrag
        ? [
            ...(eigene.some((b) => b.art === "anfangsbestand")
              ? []
              : [{ jahr: vortrag.jahr, art: "anfangsbestand" as const, tage: vortrag.werte.resturlaub ?? 0, datum: beginn }]),
            { jahr: vortrag.jahr, art: "korrektur", tage: -(vortrag.werte.urlaubGenommen ?? 0), datum: beginn },
          ]
        : [];
      const bestand = [...eigene, ...ausVortrag].filter((b) => b.art === "anfangsbestand").map((b) => b.jahr);
      // Nach dem Austritt entsteht kein Urlaub mehr: Das Konto endet mit dem letzten Jahr der Beschäftigung
      const letztes = e.austritt ? Math.min(jahr, kalenderjahr(e.austritt)) : jahr;
      const erste = [letztes, ...eigene.map((b) => b.jahr), ...zeilen.filter((z) => z.art === "urlaub").map((z) => kalenderjahr(z.von))];
      const arbeitetFeiertags = lohndaten.imMonat(e, jahr, 1).arbeitetFeiertags;
      const fassungen = lohndaten.fassungen(e.id).map(({ gueltigAb, werte }) => ({
        gueltigAb,
        urlaubstage: werte.urlaubstage ?? null,
        arbeitszeit: wochenplan(werte.arbeitszeit ?? []),
      }));
      return [
        e.id,
        {
          eingabe: {
            eintritt: e.eintritt,
            austritt: e.austritt,
            fassungen: fassungen.length > 0 ? fassungen : [{ gueltigAb: e.eintritt, urlaubstage: null, arbeitszeit: wochenplan([]) }],
            abwesenheiten: zeilen,
            buchungen: [...eigene, ...ausVortrag],
            verfall: urlaubsverfall,
            feiertage: arbeitetFeiertags ? () => new Map() : feiertage,
            abJahr: Math.max(kalenderjahr(e.eintritt), bestand.length > 0 ? Math.min(...bestand) : Math.min(...erste)),
          },
          buchungen: eigene,
          abwesenheiten: zeilen,
          vortragJahr: vortrag?.jahr ?? null,
        },
      ];
    }),
  );
}
