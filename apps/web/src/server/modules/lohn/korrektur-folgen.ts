import { type Cents, formatEuro, kalenderjahr, lstaKey, lstaLabel, lstaZeitraumAm, monatsname } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import type { KorrekturDifferenz } from "../../db/openbuch/lohn-steuer.ts";
import { turnusDesJahres } from "./anmeldung-turnus.ts";
import type { Payslip } from "./payroll.ts";

/* Welche Meldungen, Anmeldungen und Bescheinigungen eine Lohnkorrektur ändert und wann das Finanzamt sie nicht mehr zulässt */

export interface KorrekturFolge {
  titel: string;
  text: string;
  link?: string;
}

export const steuerDifferenz = (d: KorrekturDifferenz): Cents => d.lohnsteuer + d.soli + d.kirchensteuer;
const steuerGeaendert = (d: KorrekturDifferenz) => d.lohnsteuer !== 0 || d.soli !== 0 || d.kirchensteuer !== 0;
const mitVorzeichen = (n: Cents) => `${n > 0 ? "+" : ""}${formatEuro(n)}`;

/** Die Lohnsteuerbescheinigung des Jahres ist beim Finanzamt und nicht storniert */
async function bescheinigt(q: Db | Tx, employeeId: string, jahr: number): Promise<boolean> {
  const s = schema.lstbSubmissions;
  const zeilen = await q
    .select({ art: s.art })
    .from(s)
    .where(and(eq(s.employeeId, employeeId), eq(s.year, jahr), sql`((${s.kind} = 'send' and ${s.ok}) or ${s.kind} = 'portal')`))
    .orderBy(asc(s.createdAt));
  const letzte = zeilen.at(-1);
  return letzte !== undefined && letzte.art !== "storno";
}

/** Warum sich der Lohnsteuerabzug des Monats nicht mehr ändern lässt (§ 41c Abs. 3 EStG); null, wenn er es darf oder gleich bleibt */
export async function steuerSperre(q: Db | Tx, alt: Payslip, d: KorrekturDifferenz, heute: string): Promise<string | null> {
  if (!steuerGeaendert(d)) return null;
  const stattdessen =
    steuerDifferenz(d) > 0
      ? "Zu wenig einbehaltene Lohnsteuer zeigst du dem Finanzamt an (§ 41c Abs. 4 EStG). Eine Nachzahlung trägst du im laufenden Monat als Bezug ein."
      : "Die Person holt sich zu viel einbehaltene Lohnsteuer mit der Einkommensteuererklärung.";
  if (await bescheinigt(q, alt.employeeId, alt.year)) {
    return `Die Lohnsteuerbescheinigung ${alt.year} ist schon übermittelt. Danach darf die Firma die Lohnsteuer nicht mehr ändern (§ 41c Abs. 3 Satz 1 EStG). ${stattdessen}`;
  }
  if (alt.year < kalenderjahr(heute)) {
    return `Das Jahr ${alt.year} ist vorbei. Die Lohnsteuer eines alten Jahres ändert OpenBuch nicht: Eine Erstattung geht nur noch mit dem Jahresausgleich, eine Nachforderung nach dem Jahresarbeitslohn (§ 41c Abs. 3 EStG). ${stattdessen}`;
  }
  return null;
}

async function anmeldung(q: Db | Tx, alt: Payslip, d: KorrekturDifferenz): Promise<KorrekturFolge[]> {
  if (!steuerGeaendert(d)) return [];
  const { turnus } = await turnusDesJahres(kalenderjahr(alt.zahltag), q);
  const zeitraum = lstaZeitraumAm(alt.zahltag, turnus);
  const s = schema.lstaSubmissions;
  const [abgegeben] = await q
    .select({ id: s.id })
    .from(s)
    .where(and(eq(s.year, zeitraum.year), eq(s.zeitraum, zeitraum.zeitraum), inArray(s.kind, ["send", "vermerk"]), eq(s.ok, true)))
    .limit(1);
  return [
    {
      titel: `Lohnsteuer-Anmeldung ${lstaLabel(zeitraum)}: ${mitVorzeichen(steuerDifferenz(d))}`,
      text: abgegeben ? "Schon abgegeben. Gib eine berichtigte Anmeldung ab." : "Noch nicht abgegeben. Sie enthält dann die neuen Werte.",
      link: `/lohn/anmeldung/${lstaKey(zeitraum)}`,
    },
  ];
}

/** Ein unterbliebener Abzug der Beiträge lässt sich nur begrenzt nachholen (§ 28g Satz 3 SGB IV) */
async function nachholen(q: Db | Tx, alt: Payslip, d: KorrekturDifferenz): Promise<KorrekturFolge[]> {
  if (d.svArbeitnehmer <= 0 || d.brutto > 0) return [];
  const p = schema.payslips;
  const [spaetere] = await q
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(
      and(
        eq(p.employeeId, alt.employeeId),
        isNotNull(p.lockedAt),
        isNull(schema.payslipCancellations.id),
        sql`${p.year} * 12 + ${p.month} > ${alt.year * 12 + alt.month}`,
      ),
    );
  if ((spaetere?.n ?? 0) < 3) return [];
  return [
    {
      titel: `Anteil der Person zur Sozialversicherung: ${mitVorzeichen(d.svArbeitnehmer)}`,
      text: "Einen vergessenen Abzug darf die Firma nur bei den drei nächsten Lohnzahlungen nachholen, danach nur, wenn sie daran kein Verschulden trifft (§ 28g Satz 3 SGB IV). Sonst trägt sie ihn selbst.",
    },
  ];
}

export async function folgenDer(q: Db | Tx, alt: Payslip, neu: Payslip, d: KorrekturDifferenz, heute: string): Promise<KorrekturFolge[]> {
  const monat = monatsname(alt.year, alt.month);
  const beitraege = d.svArbeitnehmer + d.svArbeitgeber;
  const kasse = alt.mitarbeiter.lohn.art === "minijob" ? "Minijob-Zentrale" : alt.mitarbeiter.krankenkasse;
  const entgelt = neu.svBrutto - alt.svBrutto;
  return [
    ...(await anmeldung(q, alt, d)),
    ...(beitraege === 0
      ? []
      : [
          {
            titel: `Beitragsnachweis ${monat}, ${kasse}: ${mitVorzeichen(beitraege)}`,
            text: "Beiträge gehören in den Monat, für den der Lohn ist. Hast du den Nachweis schon abgegeben, zeigt das SV-Meldeportal den geänderten Stand; berichtige ihn dort.",
            link: `/sv-meldeportal?jahr=${alt.year}&monat=${alt.month}`,
          },
        ]),
    ...(await nachholen(q, alt, d)),
    ...(entgelt === 0
      ? []
      : [
          {
            titel: `Beitragspflichtiges Entgelt: ${mitVorzeichen(entgelt)}`,
            text: "Ist für diese Zeit schon eine Jahresmeldung, Abmeldung oder Unterbrechung abgegeben, storniere sie und melde neu. Dasselbe gilt für den Lohnnachweis an die Unfallversicherung.",
            link: `/sv-meldeportal?jahr=${kalenderjahr(heute)}&monat=${Number(heute.slice(5, 7))}`,
          },
        ]),
    ...((await bescheinigt(q, alt.employeeId, alt.year))
      ? [
          {
            titel: `Lohnsteuerbescheinigung ${alt.year}`,
            text: "Schon übermittelt. Prüf dort, ob eine Korrektur nötig ist.",
            link: `/lohn/bescheinigung/${alt.year}`,
          },
        ]
      : []),
  ];
}
