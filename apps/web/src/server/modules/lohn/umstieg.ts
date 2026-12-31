import { currentMonth, kalenderjahr, monatsname } from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { openbuchEinstellungen } from "../../db/openbuch/lohn.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { listKassen } from "./krankenkassen.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { ladeLohndaten } from "./lohndaten.ts";
import { ladeVortraege } from "./vortraege.ts";

/*
 * Umstieg von einem anderen Lohnprogramm (docs/lohn-umstieg.md): ab wann OpenBuch rechnet, was das bisherige Programm noch
 * abschließt, und für wen Werte der Monate davor fehlen.
 */

const BEREICH = "lohn-umstieg";

/** Was sich nur von Hand abhaken lässt; der Rest ergibt sich aus den Daten */
export const UMSTIEG_SCHRITTE = ["abrechnungen", "meldungen", "abmeldung", "unfallversicherung", "unterlagen"] as const;

export const umstiegSchema = z.object({
  /** Erster Monat, den OpenBuch abrechnet */
  ersterMonat: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM")
    .nullable()
    .default(null),
  erledigt: z.array(z.enum(UMSTIEG_SCHRITTE)).default([]),
});

async function ladeEinstellung(q: Db | Tx) {
  const [zeile] = await q.select({ werte: openbuchEinstellungen.werte }).from(openbuchEinstellungen).where(eq(openbuchEinstellungen.bereich, BEREICH));
  return umstiegSchema.parse(zeile?.werte ?? {});
}

export async function saveUmstieg(actor: string, input: z.input<typeof umstiegSchema>): Promise<void> {
  const werte = umstiegSchema.parse(input);
  await withActor(actor, async (tx) => {
    await tx
      .insert(openbuchEinstellungen)
      .values({ bereich: BEREICH, werte })
      .onConflictDoUpdate({ target: openbuchEinstellungen.bereich, set: { werte, geaendertAt: new Date() } });
  });
}

export type UmstiegStatus = "nicht-noetig" | "fehlt" | "eingetragen";

const alsMonat = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/** Der gewählte Monat, sonst der erste Lohnlauf, sonst der laufende Monat */
async function beginn(q: Db | Tx, gewaehlt: string | null): Promise<string> {
  if (gewaehlt) return gewaehlt;
  const [erster] = await q
    .select({ year: schema.payrollRuns.year, month: schema.payrollRuns.month })
    .from(schema.payrollRuns)
    .orderBy(asc(schema.payrollRuns.year), asc(schema.payrollRuns.month))
    .limit(1);
  const { year, month } = erster ?? currentMonth();
  return alsMonat(year, month);
}

export async function umstieg(q: Db | Tx = db) {
  const [einstellung, betrieb, kassen, employees] = await Promise.all([
    ladeEinstellung(q),
    loadLohnbetrieb(q),
    listKassen(q),
    q.select().from(schema.employees).orderBy(asc(schema.employees.personalnummer)),
  ]);
  const monat = await beginn(q, einstellung.ersterMonat);
  const jahr = kalenderjahr(`${monat}-01`);
  const nummer = Number(monat.slice(5));
  const vortraege = await ladeVortraege(
    q,
    employees.map((e) => e.id),
    jahr,
  );
  const lohndaten = await ladeLohndaten(
    q,
    employees.map((e) => e.id),
  );
  const personen = employees
    .filter((e) => e.austritt === null || e.austritt.slice(0, 7) >= monat)
    .map((e) => {
      const vortrag = vortraege.find((v) => v.employeeId === e.id && v.art === "system") ?? null;
      // Ein Monat ohne Lohn, etwa in der Elternzeit, hat keine Werte
      const mitLohn = Array.from({ length: nummer - 1 }, (_, i) => i + 1).some(
        (m) => alsMonat(jahr, m) >= e.eintritt.slice(0, 7) && (vermerkImMonat(e, jahr, m)?.grund ?? "extern") === "extern",
      );
      const status: UmstiegStatus = vortrag ? "eingetragen" : mitLohn ? "fehlt" : "nicht-noetig";
      return {
        id: e.id,
        name: `${e.vorname} ${e.nachname}`,
        art: e.art,
        nachElstam: e.art !== "minijob" || !e.pauschsteuer,
        betriebsrente: lohndaten.imMonat(e, jahr, nummer).vorsorge.length > 0,
        privat: e.krankenversicherung === "privat",
        eintritt: e.eintritt,
        status,
        vortrag,
        /** Früherer Arbeitgeber im selben Jahr */
        vorarbeitgeber: vortraege.find((v) => v.employeeId === e.id && v.art === "vorarbeitgeber") ?? null,
      };
    });
  const versicherte = employees.filter((e) => e.art === "beschaeftigt" && e.krankenkasseBetriebsnummer !== "");
  return {
    ersterMonat: monat,
    jahr,
    /** Letzter Monat, den das bisherige Programm im selben Jahr abrechnet; 0 beim Beginn im Januar */
    bisMonat: nummer - 1,
    monatsname: monatsname(jahr, nummer),
    erledigt: einstellung.erledigt,
    personen,
    betriebsdaten: betrieb.betriebsnummer !== "",
    /** Alle genutzten Kassen sind hinterlegt; vor dem ersten Mitarbeiter braucht es wenigstens eine */
    kassenAngelegt:
      employees.length === 0 ? kassen.length > 0 : versicherte.every((e) => kassen.some((k) => k.betriebsnummer === e.krankenkasseBetriebsnummer)),
  };
}
