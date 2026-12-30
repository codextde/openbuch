import type { AKTE_ARTEN } from "@haben/core";
import { blattPdf, LOHN_VORLAGEN, type LohnVorlage, type VorlagePerson } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { type Employee, imLaufendenMonat, ladeLohndaten } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { protokolliere } from "./zugriff.ts";

/* Vorlagen zur Einstellung (packages/dokumente/src/openbuch/lohn-vorlagen.ts), leer oder mit den Angaben einer Person */

export const VORLAGE_ARTEN = Object.keys(LOHN_VORLAGEN) as [LohnVorlage, ...LohnVorlage[]];
export const VORLAGEN = VORLAGE_ARTEN.map((art) => ({ art, name: LOHN_VORLAGEN[art].name, hilfe: LOHN_VORLAGEN[art].hilfe }));

async function vorlagePerson(id: string): Promise<VorlagePerson | null> {
  const [zeile] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  if (!zeile) return null;
  const [e] = (await imLaufendenMonat(db, [zeile])) as [Employee];
  const angaben = (await ladeLohndaten(db, [id])).angaben(id);
  return {
    ...e,
    geburtsname: angaben?.geburtsname ?? "",
    geburtsort: [angaben?.geburtsort, angaben?.geburtsland].filter(Boolean).join(", "),
    staatsangehoerigkeit: angaben?.staatsangehoerigkeit ?? "",
    minijob: e.art === "minijob",
    wochenstunden: e.arbeitszeit.reduce((summe, n) => summe + n, 0),
    arbeitstage: e.arbeitszeit.filter((n) => n > 0).length,
  };
}

/** null, wenn es die Person nicht gibt */
export async function vorlagePdf(actor: string, art: LohnVorlage, employeeId: string | null, heute: string) {
  const person = employeeId ? await vorlagePerson(employeeId) : null;
  if (employeeId && !person) return null;
  const { name, blatt } = LOHN_VORLAGEN[art];
  if (employeeId) await protokolliere(actor, [{ employeeId, gegenstand: `Vorlage ${name}` }], true);
  const pdf = blattPdf(blatt({ firma: await loadCompany(), person, heute }));
  return { pdf, filename: `${name.replaceAll(", ", "-").replaceAll(" ", "-")}${person ? `-${person.nachname}` : ""}.pdf` };
}

/** Wohin eine ausgefüllte Vorlage in der Akte gehört */
export const VORLAGE_AKTE = {
  personalbogen: "personalbogen",
  "personalbogen-minijob": "personalbogen",
  kinder: "elternschaft",
  "rv-befreiung": "rv_befreiung",
  arbeitsvertrag: "arbeitsvertrag",
} as const satisfies Record<LohnVorlage, keyof typeof AKTE_ARTEN>;
