import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  EMPFEHLUNG_STEUER,
  EMPFEHLUNG_ZEITRAEUME,
  EMPFEHLUNGEN,
  type Empfehlung,
  type EmpfehlungSteuer,
  type EmpfehlungZeitraum,
} from "../../../openbuch/austausch/begriffe.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { openbuchKanzlei as kanzlei } from "../../db/openbuch/austausch.ts";

/* Einstellungen › Meine Steuerberatung: Kontaktdaten und Zusammenarbeit trägt die Firma ein, die Empfehlung die Kanzlei */

const zeile = (max: number) => z.string().trim().max(max, `Höchstens ${max} Zeichen.`);

export const kanzleiSchema = z.object({
  zusammenarbeit: z.enum(["offen", "openbuch", "datev", "belege", "keine"]),
  kanzlei: zeile(120),
  ansprechpartner: zeile(120),
  strasse: zeile(120),
  plz: zeile(10),
  ort: zeile(80),
  telefon: zeile(40),
  email: z.union([z.literal(""), z.email("Das ist keine gültige E-Mail-Adresse.").max(200)]),
  website: z.union([z.literal(""), z.url({ protocol: /^https?$/, message: "Die Adresse beginnt mit https:// oder http://." }).max(200)]),
});

export const empfehlungSchema = z.object({
  empfehlung: z.enum(Object.keys(EMPFEHLUNGEN) as [Empfehlung, ...Empfehlung[]]).nullable(),
  zeitraum: z.enum(Object.keys(EMPFEHLUNG_ZEITRAEUME) as [EmpfehlungZeitraum, ...EmpfehlungZeitraum[]]).nullable(),
  steuer: z.enum(Object.keys(EMPFEHLUNG_STEUER) as [EmpfehlungSteuer, ...EmpfehlungSteuer[]]).nullable(),
  notiz: zeile(500),
});

const LEER = {
  zusammenarbeit: "offen" as const,
  kanzlei: "",
  ansprechpartner: "",
  strasse: "",
  plz: "",
  ort: "",
  telefon: "",
  email: "",
  website: "",
  empfehlung: null,
  empfehlungZeitraum: null,
  empfehlungSteuer: null,
  empfehlungNotiz: "",
  empfehlungAt: null,
};

export async function ladeKanzlei() {
  const [row] = await db.select().from(kanzlei).where(eq(kanzlei.id, 1));
  if (!row) return LEER;
  const { id: _, ...daten } = row;
  return daten;
}

const speichere = (actor: string, werte: Partial<typeof kanzlei.$inferInsert>) =>
  withActor(actor, (tx) =>
    tx
      .insert(kanzlei)
      .values({ id: 1, ...werte })
      .onConflictDoUpdate({ target: kanzlei.id, set: werte }),
  );

export async function speichereKanzlei(actor: string, daten: z.output<typeof kanzleiSchema>): Promise<void> {
  await speichere(actor, daten);
}

/** Welchen Export die Kanzlei haben möchte; der Download wählt ihn vor. Ohne Empfehlung fallen Zeitraum und Notiz weg */
export async function speichereEmpfehlung(actor: string, { empfehlung, zeitraum, steuer, notiz }: z.output<typeof empfehlungSchema>): Promise<void> {
  await speichere(actor, {
    empfehlung,
    empfehlungZeitraum: empfehlung ? zeitraum : null,
    empfehlungSteuer: empfehlung === "datev" ? steuer : null,
    empfehlungNotiz: empfehlung ? notiz : "",
    empfehlungAt: empfehlung ? sql`now()` : null,
  } as Partial<typeof kanzlei.$inferInsert>);
}

/** Ob es einen Zugang der Steuerberatung gibt; ohne ihn liest niemand, was die Firma in den Austausch legt */
export async function hatKanzleiZugang(): Promise<boolean> {
  const { user } = schema;
  const [zugang] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "steuerberatung"), isNull(user.lockedAt)))
    .limit(1);
  return zugang !== undefined;
}
