import { berichtCsv, type KugListe, type KugPerson, krankengeldListe, kugAntrag, kugAntragsfrist, type KurzarbeitErgebnis, monatsgrenzen } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { kurzarbeit, kurzarbeitAntraege, kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { LohnError } from "./employees.ts";
import { alsTag, jahrMonat, type KurzarbeitZeitraum, monatSchema } from "./kurzarbeit.ts";
import { gleicheWerte } from "./kurzarbeit-daten.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { beschaeftigteImMonat } from "./payroll.ts";

/*
 * Leistungsantrag bei der Agentur für Arbeit und die Liste für die Krankenkasse, aus den festgeschriebenen Abrechnungen eines Monats.
 * Nach dem ersten Antrag kennzeichnet die Liste, was sich geändert hat.
 */

/** Beschäftigte ohne Auszubildende, ohne beteiligte Geschäftsführer; für eine Abteilung die eingetragene Zahl (§ 96 Abs. 1 Nr. 4 SGB III) */
export const zahlDerBeschaeftigten = (k: Pick<KurzarbeitZeitraum, "beschaeftigte">, imMonat: readonly { art: string; gruppe: string }[]): number =>
  k.beschaeftigte ?? imMonat.filter((e) => e.art !== "ggf" && e.gruppe !== "azubi" && e.gruppe !== "dual").length;

interface Abgerechnet {
  id: string;
  name: string;
  svNummer: string;
  steuerklasse: number;
  faktor: number;
  vermerk: string;
  kasse: { name: string; betriebsnummer: string };
  k: KurzarbeitErgebnis;
}

/** Personen der Kurzarbeit mit festgeschriebener Abrechnung im Monat, nach Personalnummer */
export async function abgerechnete(q: Db | Tx, kurzarbeitId: string, monat: string): Promise<Abgerechnet[]> {
  const p = schema.payslips;
  const [jahr, m] = jahrMonat(monat);
  const zeilen = await q
    .select({ id: p.employeeId, mitarbeiter: p.mitarbeiter, sv: p.sv, vermerk: kurzarbeitMonate.vermerk })
    .from(p)
    .innerJoin(
      kurzarbeitMonate,
      and(eq(kurzarbeitMonate.employeeId, p.employeeId), eq(kurzarbeitMonate.monat, alsTag(monat)), eq(kurzarbeitMonate.kurzarbeitId, kurzarbeitId)),
    )
    .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, jahr), eq(p.month, m), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(schema.employees.personalnummer));
  return zeilen.flatMap(({ id, mitarbeiter: a, sv, vermerk }) =>
    sv.kurzarbeit
      ? [
          {
            id,
            name: `${a.nachname}, ${a.vorname}`,
            svNummer: a.svNummer,
            steuerklasse: a.lohn.steuerklasse,
            faktor: a.lohn.faktor,
            vermerk,
            kasse: { name: a.krankenkasse, betriebsnummer: a.krankenkasseBetriebsnummer },
            k: sv.kurzarbeit,
          },
        ]
      : [],
  );
}

export const letzterAntrag = async (q: Db | Tx, kurzarbeitId: string, monat: string) =>
  (
    await q
      .select()
      .from(kurzarbeitAntraege)
      .where(and(eq(kurzarbeitAntraege.kurzarbeitId, kurzarbeitId), eq(kurzarbeitAntraege.monat, alsTag(monat))))
      .orderBy(desc(kurzarbeitAntraege.createdAt))
      .limit(1)
  )[0] ?? null;

type Antrag = NonNullable<Awaited<ReturnType<typeof letzterAntrag>>>;

/** In der Reihenfolge des früheren Antrags, neue Personen am Ende; wer keinen Anspruch mehr hat, bleibt mit 0 € stehen (Hinweise Kug, 3.0.1) */
async function personenDerListe(q: Db | Tx, jetzt: readonly Abgerechnet[], frueher: Antrag | null): Promise<KugPerson[]> {
  const person = (a: Abgerechnet, korrektur: boolean): KugPerson => ({ ...a, korrektur });
  const mitKug = jetzt.filter((a) => a.k.kug > 0);
  if (!frueher) return mitKug.map((a) => person(a, false));
  const namen = new Map(
    (
      await q
        .select({ id: schema.employees.id, vorname: schema.employees.vorname, nachname: schema.employees.nachname, svNummer: schema.employees.svNummer })
        .from(schema.employees)
    ).map((e) => [e.id, e]),
  );
  const alte = frueher.werte.map(({ id, k }): KugPerson => {
    const a = mitKug.find((x) => x.id === id);
    if (a) return person(a, !gleicheWerte(a.k, k));
    const e = namen.get(id);
    return {
      name: e ? `${e.nachname}, ${e.vorname}` : "Unbekannt",
      svNummer: e?.svNummer ?? "",
      steuerklasse: 1,
      faktor: 1000,
      vermerk: "",
      k: null,
      korrektur: true,
    };
  });
  return [...alte, ...mitKug.filter((a) => !frueher.werte.some((w) => w.id === a.id)).map((a) => person(a, true))];
}

/** Hat sich seit dem letzten Antrag etwas geändert? */
export const andersAlsBeantragt = (jetzt: readonly Pick<Abgerechnet, "id" | "k">[], frueher: Pick<Antrag, "werte">): boolean => {
  const mitKug = jetzt.filter((a) => a.k.kug > 0);
  return mitKug.length !== frueher.werte.length || mitKug.some((a) => !gleicheWerte(a.k, frueher.werte.find((w) => w.id === a.id)?.k ?? null));
};

async function zeitraum(q: Db | Tx, id: string): Promise<KurzarbeitZeitraum> {
  const [k] = await q.select().from(kurzarbeit).where(eq(kurzarbeit.id, id));
  if (!k) throw new LohnError("Diese Kurzarbeit gibt es nicht mehr.");
  return k;
}

export const kurzarbeitDateiSchema = z.object({
  id: z.uuid(),
  monat: monatSchema,
  /** Leistungsantrag oder die Liste einer Krankenkasse nach ihrer Betriebsnummer */
  liste: z.union([z.literal("agentur"), z.string().regex(/^kasse-\d{8}$/)]),
  format: z.enum(["pdf", "csv"]),
});

/** Abrechnungsliste mit den Angaben für den Leistungsantrag, oder die Liste einer Krankenkasse */
export async function kurzarbeitDatei(input: z.input<typeof kurzarbeitDateiSchema>, heute: string) {
  const { id, monat, liste, format } = kurzarbeitDateiSchema.parse(input);
  const [k, alle, firma, betrieb, frueher] = [
    await zeitraum(db, id),
    await abgerechnete(db, id, monat),
    await loadCompany(),
    await loadLohnbetrieb(),
    await letzterAntrag(db, id, monat),
  ];
  const [jahr, m] = jahrMonat(monat);
  const kopf: Omit<KugListe, "personen" | "korrektur"> = {
    jahr,
    monat: m,
    firma: firma.name,
    betriebsnummer: betrieb.betriebsnummer,
    kugNummer: k.kugNummer,
    ausfallNummer: k.ausfallNummer,
    abteilung: k.abteilung,
    beschaeftigte: zahlDerBeschaeftigten(k, await beschaeftigteImMonat(jahr, m, db)),
  };
  const kasse = alle.find((a) => liste === `kasse-${a.kasse.betriebsnummer}` && a.k.krankengeld > 0)?.kasse;
  if (liste !== "agentur" && !kasse) throw new LohnError("Für diese Krankenkasse gibt es in dem Monat kein Krankengeld.");
  if (liste === "agentur" && alle.length === 0 && !frueher)
    throw new LohnError("In diesem Monat ist noch keine Abrechnung mit Kurzarbeitergeld festgeschrieben.");
  const bericht = kasse
    ? krankengeldListe(
        {
          ...kopf,
          personen: alle.filter((a) => a.kasse.betriebsnummer === kasse.betriebsnummer && a.k.krankengeld > 0).map((a) => ({ ...a, korrektur: false })),
          korrektur: false,
        },
        { name: kasse.name, iban: firma.iban, bank: firma.bank },
      )
    : kugAntrag({ ...kopf, personen: await personenDerListe(db, alle, frueher), korrektur: frueher !== null });
  const name = companyFilename(`${kasse ? `Krankengeld-${kasse.name}` : "Kurzarbeitergeld"}-${monat}`, firma.name, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename: name } : { format, pdf: await buildBerichtPdf(bericht, heute), filename: name };
}

export const kurzarbeitAntragSchema = z.object({ id: z.uuid(), monat: monatSchema, gestelltAm: z.iso.date("Trag ein, wann du den Antrag gestellt hast.") });

/** Hält fest, was beantragt ist; danach zeigt OpenBuch, wenn eine Korrektur nötig wird */
export async function vermerkeKurzarbeitAntrag(actor: string, input: z.input<typeof kurzarbeitAntragSchema>, heute: string): Promise<void> {
  const { id, monat, gestelltAm } = kurzarbeitAntragSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [k] = await tx.select().from(kurzarbeit).where(eq(kurzarbeit.id, id)).for("update");
    if (!k) throw new LohnError("Diese Kurzarbeit gibt es nicht mehr.");
    const [jahr, m] = jahrMonat(monat);
    if (gestelltAm > heute) throw new LohnError("Der Tag des Antrags liegt in der Zukunft.");
    if (gestelltAm <= monatsgrenzen(jahr, m).letzter) throw new LohnError("Kurzarbeitergeld beantragst du erst nach Ablauf des Monats (§ 325 Abs. 3 SGB III).");
    const jetzt = await abgerechnete(tx, id, monat);
    const frueher = await letzterAntrag(tx, id, monat);
    const mitKug = jetzt.filter((a) => a.k.kug > 0);
    if (mitKug.length === 0 && !frueher) throw new LohnError("In diesem Monat ist noch keine Abrechnung mit Kurzarbeitergeld festgeschrieben.");
    if (frueher && !andersAlsBeantragt(jetzt, frueher)) throw new LohnError("Dieser Antrag ist schon vermerkt, und seitdem hat sich nichts geändert.");
    const { bundesland } = await loadCompany(tx);
    // Neue Personen und ein erster Antrag nur in der Ausschlussfrist, Korrekturen auch danach (Hinweise Kug, Nr. 1.0.3)
    const frist = kugAntragsfrist(jahr, m, bundesland);
    if (gestelltAm > frist && mitKug.some((a) => !frueher?.werte.some((w) => w.id === a.id)))
      throw new LohnError(
        `Die Frist für diesen Monat endete am ${frist.split("-").reverse().join(".")} (§ 325 Abs. 3 SGB III). Ein Antrag für neue Personen ist danach nicht mehr möglich.`,
      );
    const werte = [
      ...(frueher?.werte.flatMap((w) => mitKug.filter((a) => a.id === w.id)) ?? []),
      ...mitKug.filter((a) => !frueher?.werte.some((w) => w.id === a.id)),
    ].map((a) => ({ id: a.id, k: a.k }));
    await tx.insert(kurzarbeitAntraege).values({ kurzarbeitId: id, monat: alsTag(monat), gestelltAm, betrag: werte.reduce((s, w) => s + w.k.kug, 0), werte });
  });
}
