import {
  beitragsfreiNachAustritt,
  FAHRRAD_LOHNART,
  type Cents,
  datumText,
  erstatteteSteuern,
  formatEuro,
  kalenderjahr,
  kleinunternehmerImZeitraum,
  lstaKey,
  lstaLabel,
  lstaZeitraumAm,
  monatsgrenzen,
  monatsname,
  sachbezugBrutto,
} from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import type { KorrekturDifferenz } from "../../db/openbuch/lohn-steuer.ts";
import { kleinunternehmerStand } from "../stammdaten/index.ts";
import { turnusDesJahres } from "./anmeldung-turnus.ts";
import { anDritteBezahlt, anDritteIn, gegenstandDritter } from "./dritte-bezahlt.ts";
import type { Payslip } from "./payroll.ts";

/* Welche Meldungen, Anmeldungen und Bescheinigungen eine Lohnkorrektur ändert und wann das Finanzamt sie nicht mehr zulässt */

export interface KorrekturFolge {
  titel: string;
  text: string;
  link?: string;
}

type Abgerechnet = Pick<Payslip, "lohnsteuer" | "soli" | "kirchensteuer" | "steuerBrutto" | "bestandteile">;

/** Unterschied dessen, was an das Finanzamt geht: einbehaltene Steuern abzüglich der Erstattung im Jahresausgleich */
function steuerUnterschied(alt: Abgerechnet, neu: Abgerechnet) {
  const [a, n] = [erstatteteSteuern(alt.bestandteile), erstatteteSteuern(neu.bestandteile)];
  const einbehalten = [neu.lohnsteuer - alt.lohnsteuer, neu.soli - alt.soli, neu.kirchensteuer - alt.kirchensteuer];
  const erstattung = [n.lohnsteuer - a.lohnsteuer, n.soli - a.soli, n.kirchensteuer - a.kirchensteuer];
  const anders = (werte: number[]) => werte.some((w) => w !== 0);
  const gesamt: Cents = einbehalten.reduce((s, w, i) => s + w - erstattung[i]!, 0);
  return { gesamt, einbehalten: anders(einbehalten), erstattung: anders(erstattung) };
}
export const andereSteuern = (alt: Abgerechnet, neu: Abgerechnet): boolean => {
  const u = steuerUnterschied(alt, neu);
  return u.einbehalten || u.erstattung;
};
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

/**
 * Warum sich der Lohnsteuerabzug des Monats nicht mehr ändern lässt (§ 41c Abs. 3 EStG); null, wenn er es darf oder gleich bleibt.
 * Dazu gehört die Erstattung im Jahresausgleich. Beiträge bleiben zu berichtigen; an der Bescheinigung ist das nur die Korrektur
 * eines unrichtigen Datensatzes, und die ist zulässig (R 41c.1 Abs. 7 LStR).
 */
export async function steuerSperre(q: Db | Tx, alt: Payslip, neu: Abgerechnet, heute: string): Promise<string | null> {
  const u = steuerUnterschied(alt, neu);
  const steuer = u.einbehalten || u.erstattung;
  const lohn = neu.steuerBrutto !== alt.steuerBrutto;
  if (!steuer && !lohn) return null;
  const stattdessen =
    u.gesamt > 0
      ? "Zu wenig einbehaltene Lohnsteuer zeigst du dem Finanzamt an (§ 41c Abs. 4 EStG). Eine Nachzahlung trägst du im laufenden Monat als Bezug ein."
      : "Die Person holt sich zu viel einbehaltene Lohnsteuer mit der Einkommensteuererklärung.";
  if (await bescheinigt(q, alt.employeeId, alt.year)) {
    if (!steuer) {
      return `Die Lohnsteuerbescheinigung ${alt.year} ist schon übermittelt und nennt den Bruttolohn. Was du jetzt nachzahlst oder zurückbekommst, gehört als Bezug oder Abzug in den laufenden Monat (§ 38a Abs. 1 EStG).`;
    }
    return `Die Lohnsteuerbescheinigung ${alt.year} ist schon übermittelt. Danach darf die Firma die Lohnsteuer nicht mehr ändern (§ 41c Abs. 3 Satz 1 EStG). ${stattdessen}`;
  }
  if (steuer && alt.year < kalenderjahr(heute)) {
    // Der Ausgleich selbst geht noch mit der Abrechnung für Februar (§ 42b Abs. 3 Satz 1 EStG)
    const frist = monatsgrenzen(alt.year + 1, 2).letzter;
    if (!u.einbehalten && heute <= frist) return null;
    if (!u.einbehalten) return `Der Jahresausgleich für ${alt.year} ging nur bis zum ${datumText(frist)} (§ 42b Abs. 3 Satz 1 EStG). ${stattdessen}`;
    return `Das Jahr ${alt.year} ist vorbei. Die Lohnsteuer eines alten Jahres ändert OpenBuch nicht: Eine Erstattung geht nur noch mit dem Jahresausgleich, eine Nachforderung nach dem Jahresarbeitslohn (§ 41c Abs. 3 EStG). ${stattdessen}`;
  }
  return null;
}

async function anmeldung(q: Db | Tx, alt: Payslip, neu: Payslip): Promise<KorrekturFolge[]> {
  if (!andereSteuern(alt, neu)) return [];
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
      titel: `Lohnsteuer-Anmeldung ${lstaLabel(zeitraum)}: ${mitVorzeichen(steuerUnterschied(alt, neu).gesamt)}`,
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

/** Die private Nutzung von Dienstwagen und Fahrrad ist eine Leistung an die Person und steht in der Voranmeldung ihres Monats (buchung.ts) */
async function umsatzsteuer(q: Db | Tx, alt: Payslip, neu: Payslip): Promise<KorrekturFolge[]> {
  const wagen = sachbezugBrutto(neu.bestandteile) - sachbezugBrutto(alt.bestandteile);
  const { letzter } = monatsgrenzen(alt.year, alt.month);
  if (wagen === 0 || kleinunternehmerImZeitraum(await kleinunternehmerStand(q), { von: letzter, bis: letzter }) === "ganz") return [];
  return [
    {
      titel: `Umsatzsteuer ${monatsname(alt.year, alt.month)}, ${neu.bestandteile.some((b) => b.lohnart === FAHRRAD_LOHNART) ? "Dienstwagen und Fahrrad" : "Dienstwagen"}: ${mitVorzeichen(wagen)} brutto`,
      text: "Ist die Voranmeldung für diese Zeit schon abgegeben, gib eine berichtigte ab.",
      link: "/umsatzsteuer",
    },
  ];
}

/** Was sich je Empfänger bei Betriebsrente, vermögenswirksamen Leistungen, Versorgungswerk und Pfändung ändert */
async function anDritte(q: Db | Tx, alt: Payslip, neu: Payslip): Promise<KorrekturFolge[]> {
  const [vorher, nachher] = [anDritteIn(alt.bestandteile), anDritteIn(neu.bestandteile)];
  const geaendert = [...new Map([...vorher, ...nachher])].flatMap(([id, { name, art }]) => {
    const betrag = nachher.get(id)?.betrag ?? 0;
    const unterschied = betrag - (vorher.get(id)?.betrag ?? 0);
    return unterschied === 0 ? [] : [{ name, art, betrag, unterschied, gegenstand: gegenstandDritter(id, alt.employeeId, alt.year, alt.month) }];
  });
  if (geaendert.length === 0) return [];
  const bezahlt = await anDritteBezahlt(
    q,
    geaendert.map((d) => d.gegenstand),
  );
  const monat = monatsname(alt.year, alt.month);
  return geaendert.map(({ name, art, betrag, unterschied, gegenstand }) => {
    const zuViel = (bezahlt.get(gegenstand) ?? 0) - betrag;
    const angerechnet = art === "pfaendung" ? "Auf die Forderung zählt es mit." : "Fordere es zurück, oder verrechne es mit dem Empfänger.";
    const text =
      zuViel > 0
        ? `Schon überwiesen sind ${formatEuro(zuViel)} zu viel. ${angerechnet} Im ${monat} steht es als Guthaben.`
        : `Zu überweisen ist im ${monat} nur noch, was fehlt. Hast du ohne eine Datei aus OpenBuch gezahlt, gleich den Unterschied selbst aus.`;
    return { titel: `${name}: ${mitVorzeichen(unterschied)}`, text, link: `/lohn?jahr=${alt.year}&monat=${alt.month}` };
  });
}

export async function folgenDer(q: Db | Tx, alt: Payslip, neu: Payslip, d: KorrekturDifferenz, heute: string): Promise<KorrekturFolge[]> {
  const monat = monatsname(alt.year, alt.month);
  const beitraege = d.svArbeitnehmer + d.svArbeitgeber;
  const kasse = alt.mitarbeiter.lohn.art === "minijob" ? "Minijob-Zentrale" : alt.mitarbeiter.krankenkasse;
  const entgelt = neu.svBrutto - alt.svBrutto;
  const nurUnfall = beitragsfreiNachAustritt(neu.mitarbeiter.lohn.austritt, neu.year, neu.month);
  return [
    ...(await anmeldung(q, alt, neu)),
    ...(await umsatzsteuer(q, alt, neu)),
    ...(beitraege === 0
      ? []
      : [
          {
            titel: `Beitragsnachweis ${monat}, ${kasse}: ${mitVorzeichen(beitraege)}`,
            text: "Beiträge gehören in den Monat, für den der Lohn ist. Hast du den Nachweis schon abgegeben, zeigt das SV-Meldeportal den geänderten Stand; berichtige ihn dort.",
            link: `/sv-meldeportal?jahr=${alt.year}&monat=${alt.month}`,
          },
        ]),
    ...(await anDritte(q, alt, neu)),
    ...(await nachholen(q, alt, d)),
    ...(entgelt === 0
      ? []
      : [
          {
            titel: `${nurUnfall ? "Entgelt in der Unfallversicherung" : "Beitragspflichtiges Entgelt"}: ${mitVorzeichen(entgelt)}`,
            text: nurUnfall
              ? "Ist der Lohnnachweis an die Unfallversicherung schon abgegeben, storniere ihn und melde neu."
              : "Ist für diese Zeit schon eine Jahresmeldung, Abmeldung oder Unterbrechung abgegeben, storniere sie und melde neu. Dasselbe gilt für den Lohnnachweis an die Unfallversicherung.",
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
