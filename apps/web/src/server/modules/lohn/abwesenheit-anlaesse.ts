import { datumText, type Fehlzeit, zeitenBis, zeitenOhneLohn } from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import { fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { LohnError } from "./employees.ts";
import { fehlzeitenVon } from "./fehlzeiten.ts";
import type { EmployeeRow } from "./lohndaten.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

/*
 * Zeiten ohne Lohn aus den Abwesenheiten als Anlässe im SV-Meldeportal. Sie enden mit der Beschäftigung und ändern sich mit
 * jeder Abwesenheit, mit Ein- und Austritt (die sechs Wochen beginnen nach vier Wochen Beschäftigung) und der Art der Beschäftigung.
 */

export const ueberschneidet = (a: { von: string; bis: string | null }, b: { von: string; bis: string | null }) =>
  a.von <= (b.bis ?? "9999-12-31") && b.von <= (a.bis ?? "9999-12-31");

type Anlass = { abwesenheitId: string; art: (typeof svAnlaesse.$inferSelect)["art"]; von: string; bis: string | null };
const schluessel = (a: Anlass) => [a.abwesenheitId, a.art, a.von, a.bis].join("|");

/** Trägt die Zeiten ohne Lohn als Anlässe ein, `ohne` lässt eine Abwesenheit weg, und gibt den ersten Tag zurück, der sich ändert; null, wenn alles bleibt */
async function gleicheAnlaesseAb(tx: Tx, person: EmployeeRow, ohne: string | null): Promise<string | null> {
  const zeilen = ((await ladeAbwesenheiten(tx, [person.id])).get(person.id) ?? []).filter((z) => z.id !== ohne);
  const fortzahlung = fortzahlungVon(zeilen, person);
  const soll = zeilen.flatMap((z) =>
    zeitenBis(
      zeitenOhneLohn(
        z,
        fortzahlung.find((f) => f.id === z.id),
        person.art !== "ggf",
      ),
      person.austritt,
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

/**
 * Gleicht die Anlässe ab und rechnet die Entwürfe neu; `frueher` sind die Zeiten ohne Lohn davor. Gibt den ersten Tag zurück,
 * der sich ändert, sonst null.
 */
export async function anlaesseAngleichen(tx: Tx, person: EmployeeRow, frueher: readonly Fehlzeit[], ohne: string | null = null): Promise<string | null> {
  const ab = await gleicheAnlaesseAb(tx, person, ohne);
  if (ab === null) return null;
  await entwuerfeNeuRechnen(tx, person.id, `${ab.slice(0, 7)}-01`, frueher).catch((error: unknown) => {
    if (error instanceof LohnError)
      throw new LohnError(`Ein Entwurf der Abrechnung lässt sich damit nicht rechnen. ${error.message} Lösch den Entwurf zuerst.`);
    throw error;
  });
  return ab;
}

/** Nach einem anderen Ein- oder Austritt oder einer anderen Art der Beschäftigung ändern sich die Zeiten ohne Lohn */
export async function anlaesseNachStammdaten(tx: Tx, vorher: EmployeeRow): Promise<void> {
  const [person] = await tx.select().from(schema.employees).where(eq(schema.employees.id, vorher.id));
  if (!person || (person.eintritt === vorher.eintritt && person.austritt === vorher.austritt && person.art === vorher.art)) return;
  await anlaesseAngleichen(tx, person, await fehlzeitenVon(tx, person.id));
}
