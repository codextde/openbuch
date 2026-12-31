import { type Ausfallstunden, ausfallstunden, bezugsdauer, datumText, formatHundredths, kalenderjahr, monatsgrenzen, monatsname } from "@haben/core";
import { and, asc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { kurzarbeit, kurzarbeitAntraege, kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { berechneMonat } from "./berechnung.ts";
import { LohnError } from "./employees.ts";
import { stundenMitLohn } from "./kurzarbeit-daten.ts";
import { type Employee, imMonat } from "./lohndaten.ts";
import { ladeFeiertage } from "./lohnbetrieb.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

/*
 * Kurzarbeit eintragen (docs/lohn-kurzarbeit.md): der Zeitraum mit Anzeige und Bescheid und je Person und Monat die ausgefallenen
 * Stunden. Daraus rechnet die Abrechnung den gekürzten Lohn, das Kurzarbeitergeld und die Beiträge (§§ 95 bis 111 SGB III).
 */

export type KurzarbeitZeitraum = typeof kurzarbeit.$inferSelect;

export const monatSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Wähl den Monat.");
export const alsTag = (monat: string) => `${monat}-01`;
export const jahrMonat = (tag: string): [number, number] => [kalenderjahr(`${tag.slice(0, 7)}-01`), Number(tag.slice(5, 7))];
const nameDes = (tag: string) => monatsname(...jahrMonat(tag));

export const kurzarbeitSchema = z
  .object({
    id: z.uuid().nullable().default(null),
    abteilung: z.string().trim().max(100).default(""),
    beschaeftigte: z.number().int().min(1, "Trag mindestens eine Person ein.").max(100_000).nullable().default(null),
    grundlage: z.enum(["tarif", "betrieb", "einzeln"], "Wähl, worauf sich die Kurzarbeit stützt."),
    von: monatSchema,
    bis: monatSchema.nullable().default(null),
    angezeigtAm: z.iso.date().nullable().default(null),
    bescheidAm: z.iso.date().nullable().default(null),
    kugNummer: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^(K\d{8})?$/, "Die Kug-Nummer beginnt mit K und hat acht Ziffern, etwa K12345678.")
      .default(""),
    ausfallNummer: z.string().trim().toUpperCase().max(20).default(""),
    notiz: z.string().trim().max(500).default(""),
  })
  .superRefine((k, ctx) => {
    const falsch = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (k.bis !== null && k.bis < k.von) falsch("bis", "Der letzte Monat liegt vor dem ersten.");
    // § 99 Abs. 2 SGB III
    if (k.angezeigtAm !== null && k.angezeigtAm.slice(0, 7) > k.von)
      falsch("von", "Kurzarbeitergeld gibt es frühestens ab dem Monat, in dem die Anzeige bei der Agentur für Arbeit eingegangen ist.");
    if (k.bescheidAm !== null && k.angezeigtAm === null) falsch("angezeigtAm", "Zum Bescheid gehört der Tag, an dem die Anzeige eingegangen ist.");
    if (k.bescheidAm !== null && k.angezeigtAm !== null && k.bescheidAm < k.angezeigtAm) falsch("bescheidAm", "Der Bescheid liegt vor der Anzeige.");
  });

export async function saveKurzarbeit(actor: string, input: z.input<typeof kurzarbeitSchema>): Promise<string> {
  const { id, von, bis, ...k } = kurzarbeitSchema.parse(input);
  const werte = { ...k, von: alsTag(von), bis: bis && monatsgrenzen(...jahrMonat(bis)).letzter, updatedAt: new Date() };
  return withActor(actor, async (tx) => {
    const alle = await tx.select().from(kurzarbeit).orderBy(asc(kurzarbeit.von)).for("update");
    const andere = alle.find(
      (x) =>
        x.id !== id &&
        x.abteilung.toLowerCase() === k.abteilung.toLowerCase() &&
        (werte.bis === null || x.von <= werte.bis) &&
        (x.bis === null || x.bis >= werte.von),
    );
    if (andere)
      throw new LohnError(
        `${k.abteilung || "Für den ganzen Betrieb"} ist ab ${nameDes(andere.von)} schon Kurzarbeit eingetragen. Ändere den Eintrag oder trag dort das Ende ein.`,
      );
    if (!id) return (await tx.insert(kurzarbeit).values(werte).returning({ id: kurzarbeit.id }))[0]!.id;
    const monate = await tx
      .select({ monat: kurzarbeitMonate.monat })
      .from(kurzarbeitMonate)
      .where(eq(kurzarbeitMonate.kurzarbeitId, id))
      .orderBy(asc(kurzarbeitMonate.monat));
    const ausserhalb = monate.find((m) => m.monat < werte.von || (werte.bis !== null && m.monat > werte.bis));
    if (ausserhalb) throw new LohnError(`Im ${nameDes(ausserhalb.monat)} sind schon Ausfallstunden eingetragen. Nimm sie heraus, bevor du den Zeitraum kürzt.`);
    const [row] = await tx.update(kurzarbeit).set(werte).where(eq(kurzarbeit.id, id)).returning({ id: kurzarbeit.id });
    if (!row) throw new LohnError("Diesen Eintrag gibt es nicht mehr.");
    return row.id;
  });
}

export async function loescheKurzarbeit(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [monat] = await tx.select({ id: kurzarbeitMonate.id }).from(kurzarbeitMonate).where(eq(kurzarbeitMonate.kurzarbeitId, id)).limit(1);
    const [antrag] = await tx.select({ id: kurzarbeitAntraege.id }).from(kurzarbeitAntraege).where(eq(kurzarbeitAntraege.kurzarbeitId, id)).limit(1);
    if (monat || antrag) throw new LohnError("Zu dieser Kurzarbeit gibt es Ausfallstunden oder Anträge. Trag stattdessen den letzten Monat ein.");
    await tx.delete(kurzarbeit).where(eq(kurzarbeit.id, id));
  });
}

export const kurzarbeitMonatSchema = z.object({
  kurzarbeitId: z.uuid(),
  employeeId: z.uuid("Wähl die Person."),
  monat: monatSchema,
  sollStunden: z.number().int().min(1, "Trag die Arbeitsstunden des Monats ein.").max(744_00, "So viele Stunden hat kein Monat."),
  ausfall: z.number().int().min(0).max(744_00),
  krank: z.number().int().min(0).max(744_00).default(0),
  feiertag: z.number().int().min(0).max(744_00).default(0),
  soll: z.number().int().min(1).max(10_000_000_00).nullable().default(null),
  istZusatz: z.number().int().min(0).max(10_000_000_00).default(0),
  erhoeht: z.boolean().default(false),
  ohneSteuer: z.boolean().default(false),
  vermerk: z.string().trim().max(200).default(""),
});

/** Stunden, die auch ohne Kurzarbeit nicht gearbeitet würden oder für die der Betrieb voll zahlt */
export async function stundenDesMonats(q: Db | Tx, personen: readonly Employee[], jahr: number, monat: number) {
  const [alle, feiertage] = [
    await ladeAbwesenheiten(
      q,
      personen.map((e) => e.id),
    ),
    (await ladeFeiertage(q))(jahr),
  ];
  return new Map(
    personen.map((e) => {
      const abwesenheiten = alle.get(e.id) ?? [];
      const { eintritt, austritt, arbeitszeit } = e;
      const bezahlt: Ausfallstunden = ausfallstunden({
        jahr,
        monat,
        eintritt,
        austritt,
        arbeitszeit,
        feiertage: e.arbeitetFeiertags ? new Map() : feiertage,
        abwesenheiten,
        fortzahlung: fortzahlungVon(abwesenheiten, e),
      });
      const { feiertagslohn = 0, urlaubslohn = 0, freistellung = 0, krankenlohn = 0 } = bezahlt;
      const voll = feiertagslohn + urlaubslohn + freistellung;
      return [e.id, { soll: stundenMitLohn(e, jahr, monat).mit, voll, feiertag: feiertagslohn, krank: krankenlohn, abwesenheiten }] as const;
    }),
  );
}

/** Kurzarbeitergeld weder für Feiertage noch für Urlaub (§ 96 Abs. 4 Satz 2, § 2 Abs. 2 EFZG), und Krankengeld nur, wer vor der Kurzarbeit krank war */
async function pruefeStunden(tx: Tx, k: KurzarbeitZeitraum, e: Employee, m: z.output<typeof kurzarbeitMonatSchema>): Promise<void> {
  if (m.ausfall + m.krank === 0) throw new LohnError("Trag die ausgefallenen Stunden ein.");
  const [jahr, monat] = jahrMonat(m.monat);
  const stunden = (await stundenDesMonats(tx, [e], jahr, monat)).get(e.id)!;
  const moeglich = m.sollStunden - stunden.voll;
  if (m.ausfall + m.krank > moeglich) {
    throw new LohnError(
      stunden.voll > 0
        ? `Von ${formatHundredths(m.sollStunden)} Stunden sind ${formatHundredths(stunden.voll)} Feiertag, Urlaub oder bezahlte Freistellung. Dafür zahlst du den vollen Lohn, Kurzarbeitergeld gibt es für höchstens ${formatHundredths(moeglich)} Stunden.`
        : `Es können nicht mehr Stunden ausfallen, als der Monat hat (${formatHundredths(m.sollStunden)}).`,
    );
  }
  if (m.feiertag > stunden.feiertag) {
    if (e.arbeitszeit.every((h) => h === 0)) throw new LohnError("Trag zuerst die Arbeitszeit der Person ein. Aus ihr folgen die Stunden an Feiertagen.");
    throw new LohnError(
      stunden.feiertag > 0
        ? `Auf Feiertage entfallen in diesem Monat ${formatHundredths(stunden.feiertag)} Stunden, nicht ${formatHundredths(m.feiertag)}.`
        : "In diesem Monat fällt für diese Person kein Feiertag auf einen Arbeitstag. Lass die Feiertagsstunden leer.",
    );
  }
  const { letzter } = monatsgrenzen(jahr, monat);
  const vorherKrank = stunden.abwesenheiten.some((a) => a.art === "krank" && a.von < k.von && a.von <= letzter && (a.bis === null || a.bis >= alsTag(m.monat)));
  if (m.krank > 0 && !vorherKrank) {
    throw new LohnError(
      `Krankengeld in Höhe des Kurzarbeitergeldes gibt es nur für Personen, die schon vor dem ${datumText(k.von)} krank waren. Trag die Krankmeldung unter „Abwesenheiten“ ein. Wer erst während der Kurzarbeit krank wird, bekommt weiter Kurzarbeitergeld.`,
    );
  }
}

async function festgeschrieben(tx: Tx, employeeId: string, monat: string): Promise<boolean> {
  const p = schema.payslips;
  const [jahr, m] = jahrMonat(monat);
  const [row] = await tx
    .select({ id: p.id })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, jahr), eq(p.month, m), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  return row !== undefined;
}

/** Person gesperrt, mit den Lohndaten des Monats; ein festgeschriebener Monat bleibt, wie er ist */
async function offenePerson(tx: Tx, employeeId: string, monat: string): Promise<Employee> {
  const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
  if (rows.length === 0) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  if (await festgeschrieben(tx, employeeId, monat))
    throw new LohnError(`Der ${nameDes(monat)} ist festgeschrieben. Storniere die Abrechnung, bevor du die Kurzarbeit änderst.`);
  return (await imMonat(tx, rows, ...jahrMonat(monat)))[0]!;
}

/** Bezugsdauer der Abteilung im Monat nach den eingetragenen Monaten davor (§ 104 SGB III) */
export async function dauerIm(q: Db | Tx, k: Pick<KurzarbeitZeitraum, "abteilung">, monat: string) {
  const zeilen = await q
    .selectDistinct({ monat: kurzarbeitMonate.monat })
    .from(kurzarbeitMonate)
    .innerJoin(kurzarbeit, eq(kurzarbeit.id, kurzarbeitMonate.kurzarbeitId))
    .where(and(eq(kurzarbeit.abteilung, k.abteilung), ne(kurzarbeitMonate.monat, alsTag(monat))));
  return bezugsdauer(
    zeilen.map((z) => z.monat.slice(0, 7)),
    monat,
  );
}

export async function saveKurzarbeitMonat(actor: string, input: z.input<typeof kurzarbeitMonatSchema>): Promise<void> {
  const m = kurzarbeitMonatSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [k] = await tx.select().from(kurzarbeit).where(eq(kurzarbeit.id, m.kurzarbeitId)).for("update");
    if (!k) throw new LohnError("Diese Kurzarbeit gibt es nicht mehr.");
    const tag = alsTag(m.monat);
    if (tag < k.von || (k.bis !== null && tag > k.bis)) throw new LohnError(`Im ${nameDes(tag)} ist keine Kurzarbeit eingetragen.`);
    const e = await offenePerson(tx, m.employeeId, m.monat);
    await pruefeStunden(tx, k, e, m);
    const dauer = await dauerIm(tx, k, m.monat);
    if (dauer.nummer > dauer.hoechstens) {
      throw new LohnError(
        `Kurzarbeitergeld gibt es längstens ${dauer.hoechstens} Monate (§ 104 SGB III), der ${nameDes(tag)} wäre der ${dauer.nummer}. seit ${nameDes(alsTag(dauer.beginn))}. Nach drei Monaten ohne Kurzarbeitergeld beginnt eine neue Bezugsdauer.`,
      );
    }
    const { kurzarbeitId, employeeId, monat: _, ...werte } = m;
    const [andere] = await tx
      .select()
      .from(kurzarbeitMonate)
      .where(and(eq(kurzarbeitMonate.employeeId, employeeId), eq(kurzarbeitMonate.monat, tag)));
    if (andere && andere.kurzarbeitId !== kurzarbeitId)
      throw new LohnError(`${e.vorname} ${e.nachname} ist im ${nameDes(tag)} schon in einer anderen Abteilung eingetragen.`);
    const { bundesland } = await loadCompany(tx);
    const vorher = bundesland ? await berechneMonat(tx, e, ...jahrMonat(tag), bundesland) : null;
    await tx
      .insert(kurzarbeitMonate)
      .values({ kurzarbeitId, employeeId, monat: tag, ...werte })
      .onConflictDoUpdate({ target: [kurzarbeitMonate.employeeId, kurzarbeitMonate.monat], set: { ...werte, updatedAt: new Date() } });
    // Was sich mit Kurzarbeit nicht rechnen lässt, wird gar nicht erst eingetragen
    const jetzt = bundesland && (vorher?.ok || andere) ? await berechneMonat(tx, e, ...jahrMonat(tag), bundesland) : null;
    if (jetzt && !jetzt.ok) throw new LohnError(jetzt.meldung);
    await entwuerfeNeuRechnen(tx, employeeId, tag);
  });
}

export const kurzarbeitMonatIdSchema = z.object({ employeeId: z.uuid(), monat: monatSchema });

export async function loescheKurzarbeitMonat(actor: string, input: z.input<typeof kurzarbeitMonatIdSchema>): Promise<void> {
  const { employeeId, monat } = kurzarbeitMonatIdSchema.parse(input);
  await withActor(actor, async (tx) => {
    await offenePerson(tx, employeeId, monat);
    await tx.delete(kurzarbeitMonate).where(and(eq(kurzarbeitMonate.employeeId, employeeId), eq(kurzarbeitMonate.monat, alsTag(monat))));
    await entwuerfeNeuRechnen(tx, employeeId, alsTag(monat));
  });
}
