import { brauchtJahresstand, inCents, kalenderjahr, LOHN_INTERVALLE, type LohnartBasis, LOHNART_BASEN, type LohnIntervall, monatsname } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { inTransaktion, withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { lohnangaben, lohnarten, lohnVortraege, type VortragArt } from "../../db/openbuch/lohnbezuege.ts";
import { angabenVon, findeLohnart, gilt, type Lohnangabe, postenVon } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { type Employee, imMonat } from "./lohndaten.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

/*
 * Bezüge und Abzüge eintragen, ändern und löschen. Festgeschriebene Monate behalten, womit sie gerechnet sind: Ändert sich
 * etwas Wiederkehrendes, endet die alte Eingabe mit dem letzten festgeschriebenen Monat und die neue beginnt danach.
 */

const betrag = (feld: string) =>
  inCents(
    z
      .number({ error: `${feld} fehlt` })
      .int()
      .min(1, `${feld} fehlt`)
      .max(10_000_000_00),
  );
const monat = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM");

export const lohnangabeSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    employeeId: z.uuid(),
    lohnart: z.string().min(1, "Wähl eine Lohnart.").max(40),
    bezeichnung: z.string().trim().max(100).default(""),
    von: monat,
    bis: monat.nullable().default(null),
    intervall: z.enum(Object.keys(LOHN_INTERVALLE) as [LohnIntervall, ...LohnIntervall[]]).default("einmal"),
    /** Hundertstelstunden */
    menge: z.number().int().min(1).max(100_000).nullable().default(null),
    satz: betrag("Satz").nullable().default(null),
    betrag: betrag("Betrag").nullable().default(null),
    /** Bleibt bei einer Pfändung außen vor (§§ 850a, 851 ZPO) */
    unpfaendbar: z.boolean().default(false),
    /** Arbeitslohn früherer Arbeitgeber des Jahres, gefragt bei Einmaligem im Jahr des Eintritts */
    vorarbeitgeber: inCents(z.number().int().min(0).max(10_000_000_00)).nullable().default(null),
    /** Lohn, den die Person im Jahr nach dem Austritt bei anderen bekommt, gefragt bei Einmaligem danach */
    nachAustritt: inCents(z.number().int().min(0).max(10_000_000_00)).nullable().default(null),
  })
  .refine((a) => a.bis === null || a.bis >= a.von, "Das Ende liegt vor dem Beginn.");

const alsDatum = (m: string) => `${m}-01`;
const naechster = (m: string) => {
  const n = kalenderjahr(alsDatum(m)) * 12 + Number(m.slice(5, 7));
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
const davor = (m: string) => {
  const n = kalenderjahr(alsDatum(m)) * 12 + Number(m.slice(5, 7)) - 2;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
const nameDes = (m: string) => monatsname(kalenderjahr(alsDatum(m)), Number(m.slice(5, 7)));

/** Monate (JJJJ-MM) mit einer gültigen festgeschriebenen Abrechnung */
export async function festeMonate(tx: Tx, employeeId: string): Promise<string[]> {
  const p = schema.payslips;
  const zeilen = await tx
    .select({ year: p.year, month: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.year), asc(p.month));
  return zeilen.map((z) => `${z.year}-${String(z.month).padStart(2, "0")}`);
}

/** Mitarbeiter gesperrt, mit den Lohndaten des Monats */
async function person(tx: Tx, id: string, m: string): Promise<Employee> {
  const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (rows.length === 0) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  return (await imMonat(tx, rows, kalenderjahr(alsDatum(m)), Number(m.slice(5, 7))))[0]!;
}

const festText = (m: string) => `Der ${nameDes(m)} ist festgeschrieben. Storniere die Abrechnung oder trag es in einem späteren Monat ein.`;

export async function saveLohnangabe(actor: string | Tx, input: z.input<typeof lohnangabeSchema>): Promise<string> {
  const { id, employeeId, vorarbeitgeber, nachAustritt, ...a } = lohnangabeSchema.parse(input);
  return inTransaktion(actor, async (tx) => {
    const e = await person(tx, employeeId, a.von);
    if (a.von < e.eintritt.slice(0, 7)) throw new LohnError(`Die Beschäftigung beginnt erst im ${nameDes(e.eintritt.slice(0, 7))}.`);
    const werte = {
      ...a,
      von: alsDatum(a.von),
      bis: a.intervall === "einmal" ? alsDatum(a.von) : a.bis && alsDatum(a.bis),
    };
    // Prüft Lohnart, Betrag und Stundensatz
    const posten = await postenVon(tx, e, a);
    const mitJahresstand = brauchtJahresstand([posten]);
    if (vorarbeitgeber !== null && mitJahresstand) await merkeLohnBeiAnderen(tx, employeeId, kalenderjahr(werte.von), "vorarbeitgeber", vorarbeitgeber);
    if (nachAustritt !== null && mitJahresstand && e.austritt !== null && e.austritt < werte.von)
      await merkeLohnBeiAnderen(tx, employeeId, kalenderjahr(werte.von), "nach_austritt", nachAustritt);
    const fest = await festeMonate(tx, employeeId);
    const neu = id === null ? await anlegen(tx, employeeId, werte, fest) : await aendern(tx, employeeId, id, werte, fest);
    await entwuerfeNeuRechnen(tx, employeeId, neu.ab);
    return neu.id;
  });
}

type Werte = Omit<typeof lohnangaben.$inferInsert, "id" | "employeeId">;

async function anlegen(tx: Tx, employeeId: string, werte: Werte, fest: readonly string[]) {
  const gesperrt = fest.find((m) => gilt({ von: werte.von, bis: werte.bis ?? null, intervall: werte.intervall }, m));
  if (gesperrt) throw new LohnError(festText(gesperrt));
  const [zeile] = await tx
    .insert(lohnangaben)
    .values({ employeeId, ...werte })
    .returning({ id: lohnangaben.id });
  return { id: zeile!.id, ab: werte.von };
}

async function gesperrteAngabe(tx: Tx, employeeId: string, id: string): Promise<Lohnangabe> {
  const [zeile] = await tx
    .select()
    .from(lohnangaben)
    .where(and(eq(lohnangaben.id, id), eq(lohnangaben.employeeId, employeeId)))
    .for("update");
  if (!zeile) throw new LohnError("Diesen Bezug gibt es nicht mehr.");
  return zeile;
}

async function aendern(tx: Tx, employeeId: string, id: string, werte: Werte, fest: readonly string[]) {
  const vorher = await gesperrteAngabe(tx, employeeId, id);
  const letzter = fest.filter((m) => gilt(vorher, m)).at(-1);
  const ab = [vorher.von, werte.von].sort()[0]!;
  if (letzter === undefined) {
    const gesperrt = fest.find((m) => gilt({ von: werte.von, bis: werte.bis ?? null, intervall: werte.intervall }, m));
    if (gesperrt) throw new LohnError(festText(gesperrt));
    await tx
      .update(lohnangaben)
      .set({ ...werte, updatedAt: new Date() })
      .where(eq(lohnangaben.id, id));
    return { id, ab };
  }
  if (vorher.intervall === "einmal") throw new LohnError(festText(letzter));
  await tx
    .update(lohnangaben)
    .set({ bis: alsDatum(letzter), updatedAt: new Date() })
    .where(eq(lohnangaben.id, id));
  // Der Takt bleibt: Die neue Eingabe beginnt mit dem nächsten Monat, in dem die alte gezählt hätte
  const beginn = werte.von > alsDatum(letzter) ? werte.von.slice(0, 7) : naechsterImTakt(vorher, letzter);
  if (werte.bis && werte.bis < alsDatum(beginn)) return { id, ab };
  return { ...(await anlegen(tx, employeeId, { ...werte, von: alsDatum(beginn) }, fest)), ab };
}

function naechsterImTakt(a: Lohnangabe, nach: string): string {
  const naechste = naechster(nach);
  return gilt({ ...a, bis: null }, naechste) ? naechste : naechsterImTakt(a, naechste);
}

/** Nimmt eine Eingabe aus einem einzelnen, gerade nicht festgeschriebenen Monat heraus; davor und danach zählt sie weiter */
export async function nimmAusMonat(tx: Tx, employeeId: string, id: string, m: string): Promise<void> {
  const a = await gesperrteAngabe(tx, employeeId, id);
  if (!gilt(a, m)) return;
  const danach = a.intervall === "einmal" ? null : alsDatum(naechsterImTakt(a, m));
  const { id: _, createdAt: __, updatedAt: ___, ...werte } = a;
  if (danach && (a.bis === null || a.bis >= danach)) await tx.insert(lohnangaben).values({ ...werte, von: danach });
  if (a.von < alsDatum(m))
    await tx
      .update(lohnangaben)
      .set({ bis: alsDatum(davor(m)), updatedAt: new Date() })
      .where(eq(lohnangaben.id, id));
  else await tx.delete(lohnangaben).where(eq(lohnangaben.id, id));
}

/** Löscht eine Eingabe; hat sie schon in festgeschriebenen Monaten gezählt, endet sie mit dem letzten davon */
export async function loescheLohnangabe(actor: string, { id, employeeId }: { id: string; employeeId: string }): Promise<void> {
  await withActor(actor, async (tx) => {
    const vorher = await gesperrteAngabe(tx, employeeId, id);
    const letzter = (await festeMonate(tx, employeeId)).filter((m) => gilt(vorher, m)).at(-1);
    if (letzter === undefined) await tx.delete(lohnangaben).where(eq(lohnangaben.id, id));
    else if (vorher.intervall === "einmal") throw new LohnError(festText(letzter));
    else
      await tx
        .update(lohnangaben)
        .set({ bis: alsDatum(letzter), updatedAt: new Date() })
        .where(eq(lohnangaben.id, id));
    await entwuerfeNeuRechnen(tx, employeeId, vorher.von);
  });
}

/**
 * Trägt gerechnete Werte an Stelle der einmaligen Eingaben eines offenen Monats ein. Was wiederkehrt, bleibt stehen und zählt mit:
 * Eingetragen wird nur, was daran fehlt.
 */
export async function ersetzeImMonat(
  tx: Tx,
  employeeId: string,
  m: string,
  neu: readonly { lohnart: string; feld: "menge" | "betrag"; wert: number }[],
): Promise<void> {
  if ((await festeMonate(tx, employeeId)).includes(m)) throw new LohnError(festText(m));
  const wiederkehrend = (await angabenVon(tx, [employeeId])).filter((a) => a.intervall !== "einmal" && gilt(a, m));
  await tx.delete(lohnangaben).where(
    and(
      eq(lohnangaben.employeeId, employeeId),
      eq(lohnangaben.von, alsDatum(m)),
      eq(lohnangaben.intervall, "einmal"),
      inArray(
        lohnangaben.lohnart,
        neu.map((n) => n.lohnart),
      ),
    ),
  );
  for (const { lohnart, feld, wert } of neu) {
    const fehlt = wiederkehrend.filter((a) => a.lohnart === lohnart).reduce((s, a) => s - (a[feld] ?? 0), wert);
    if (fehlt < 0) {
      const name = (await findeLohnart(tx, lohnart))?.name;
      throw new LohnError(
        `„${name}“ ist für ${nameDes(m)} schon wiederkehrend eingetragen, und zwar mit mehr. Beende den Bezug bei der Person und übernimm dann neu.`,
      );
    }
    if (fehlt > 0) await saveLohnangabe(tx, { employeeId, lohnart, von: m, [feld]: fehlt });
  }
  await entwuerfeNeuRechnen(tx, employeeId, alsDatum(m));
}

async function merkeLohnBeiAnderen(tx: Tx, employeeId: string, jahr: number, art: Exclude<VortragArt, "system">, arbeitslohn: number): Promise<void> {
  await tx
    .insert(lohnVortraege)
    .values({ employeeId, jahr, art, werte: { arbeitslohn } })
    .onConflictDoUpdate({ target: [lohnVortraege.employeeId, lohnVortraege.jahr, lohnVortraege.art], set: { werte: { arbeitslohn }, updatedAt: new Date() } });
}

// ------------------------------------------------------------------ Eigene Lohnarten

export const lohnartSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    name: z.string().trim().min(1, "Gib der Lohnart einen Namen.").max(60),
    basis: z.enum(Object.keys(LOHNART_BASEN) as [LohnartBasis, ...LohnartBasis[]]),
    stundenProzent: z.number().int().min(1, "Prozent von 1 bis 300").max(300, "Prozent von 1 bis 300").nullable().default(null),
    grundlage: z.string().trim().max(200).default(""),
    archiviert: z.boolean().default(false),
  })
  .refine((a) => a.basis !== "frei" || a.grundlage !== "", {
    path: ["grundlage"],
    message: "Nenn die Vorschrift, die den Bezug steuerfrei macht, etwa § 3 Nr. 15 EStG.",
  })
  // Sonst bliebe auch der Teil über 25 € und 50 € Grundlohn frei
  .refine((a) => a.archiviert || a.basis !== "frei" || (a.stundenProzent === null && !/§\s*3\s*b\b/i.test(a.grundlage)), {
    path: ["basis"],
    message: "Zuschläge für Nacht, Sonntag und Feiertag gibt es als feste Lohnarten. Sie sind nur bis zu Grenzen frei (§ 3b EStG); OpenBuch teilt sie auf.",
  });

export async function saveLohnart(actor: string, input: z.input<typeof lohnartSchema>): Promise<string> {
  const { id, ...werte } = lohnartSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [gleich] = await tx.select({ id: lohnarten.id }).from(lohnarten).where(eq(lohnarten.name, werte.name));
    if (gleich && gleich.id !== id) throw new LohnError(`Eine Lohnart „${werte.name}“ gibt es schon.`);
    if (id === null) {
      const [neu] = await tx.insert(lohnarten).values(werte).returning({ id: lohnarten.id });
      return neu!.id;
    }
    const [vorher] = await tx.select().from(lohnarten).where(eq(lohnarten.id, id)).for("update");
    if (!vorher) throw new LohnError("Diese Lohnart gibt es nicht.");
    const [benutzt] = await tx.select({ id: lohnangaben.id }).from(lohnangaben).where(eq(lohnangaben.lohnart, id)).limit(1);
    if (benutzt && (vorher.basis !== werte.basis || vorher.stundenProzent !== werte.stundenProzent)) {
      throw new LohnError("Die Lohnart ist schon verwendet; ihre Behandlung bleibt. Leg eine neue an und archiviere diese.");
    }
    await tx
      .update(lohnarten)
      .set({ ...werte, updatedAt: new Date() })
      .where(eq(lohnarten.id, id));
    return id;
  });
}
