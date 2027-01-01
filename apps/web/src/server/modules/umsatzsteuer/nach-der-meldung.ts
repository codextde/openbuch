import { type Cents, JOURNAL_KENNZAHLEN, type JournalKennzahl, kz83WieGebucht, periodKey, periodRange, type VatPeriod } from "@haben/core";
import { and, desc, eq, gt, gte, inArray, lt, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { buchungstext } from "../../rechte/sicht.ts";
import { nichtErsetzt, ustAenderungVermerke } from "../../db/openbuch/umsatzsteuer.ts";
import { herkunftVerweise } from "../buchhaltung/index.ts";
import { type GesendetAbweichung, gesendeteAbweichungen } from "./gesendet-pruefen.ts";
import { type BuchungMitKennzahlen, kennzahlenJeBuchung } from "./journal-je-buchung.ts";
import { VatError } from "./vat.ts";

/*
 * „Seit der Meldung geändert“: Buchungen, die nach der Voranmeldung kamen und eine Kennzahl ihres Zeitraums ändern. Jede
 * lässt sich mit Begründung als erledigt vermerken, etwa weil sie in die Jahreserklärung geht; der Vermerk blendet sie nur
 * aus. War die Meldung falsch, bleibt sie zu berichtigen (§ 153 Abs. 1 Satz 1 Nr. 1 AO).
 */

/** Eigene Kennzahlen der Voranmeldung; die Steuer zu Kz 81, 86, 89 und 93 und „steuerfrei“ stehen dort in keinem Feld */
const FELDER = JOURNAL_KENNZAHLEN.filter((feld) => feld.startsWith("kz") && feld !== "kz50") as JournalKennzahl[];
/** Bemessungsgrundlagen meldet die Voranmeldung in vollen Euro */
const IN_CENT: ReadonlySet<JournalKennzahl> = new Set(["kz36", "kz47", "kz61", "kz62", "kz66", "kz67", "kz85", "kz98"]);

export interface Kennzahlbetrag {
  kz: string;
  betrag: Cents;
}

export interface AenderungNachMeldung {
  entryId: string;
  /** Tag, an dem die Buchung zählt, und ihr Datum im Journal */
  tag: string;
  datum: string;
  gebuchtAm: Date;
  text: string;
  sourceType: string;
  sourceId: string;
  invoiceId: string | null;
  documentId: string | null;
  transactionId: string | null;
  voucherId: string | null;
  kennzahlen: Kennzahlbetrag[];
  /** Mehr (positiv) oder weniger Steuer */
  steuer: Cents;
  erledigt: { begruendung: string; am: Date } | null;
}

export interface GeaenderteMeldung {
  period: VatPeriod;
  vatReturnId: string;
  gesendetAm: Date;
  aenderungen: AenderungNachMeldung[];
  /** Unterschiede, die an keiner einzelnen Buchung hängen, etwa eine Fahrzeugnutzung aus dem Anlagenverzeichnis */
  ohneBuchung: Kennzahlbetrag[];
}

const kurz = (feld: string) => feld.slice(2);

/** Zuletzt gesendete Anmeldung je Zeitraum */
async function gesendete(year: number, nur: VatPeriod | undefined, q: Db | Tx) {
  const r = schema.vatReturns;
  const rows = await q
    .select({ id: r.id, year: r.year, month: r.month, sentAt: r.sentAt })
    .from(r)
    .where(and(eq(r.year, year), eq(r.status, "sent"), nur && eq(r.month, nur.month), nichtErsetzt()))
    .orderBy(r.month, desc(r.sentAt));
  return rows.filter((row, i) => row.sentAt && rows[i - 1]?.month !== row.month);
}

/** Buchungen nach der Meldung mit einer Kennzahl, samt Text und Zeitpunkt aus dem Journal */
async function spaetereBuchungen(period: VatPeriod, sentAt: Date, q: Db | Tx) {
  const e = schema.journalEntries;
  const { start, end } = periodRange(period);
  const spaeter = await q
    .select({ id: e.id, datum: e.date, gebuchtAm: e.createdAt, text: e.description })
    .from(e)
    // Eine direkte Einnahme nach § 4 UStG zählt am Leistungstag, der in einem anderen Monat liegen kann
    .where(and(gt(e.createdAt, sentAt), or(and(gte(e.date, start), lt(e.date, end)), eq(e.sourceType, "allocation"))));
  if (spaeter.length === 0) return [];
  const angaben = new Map(spaeter.map((s) => [s.id, s]));
  return (await kennzahlenJeBuchung(period, q)).flatMap((b) => {
    const eintrag = angaben.get(b.id);
    return eintrag && FELDER.some((feld) => b.kennzahlen[feld] !== 0) ? [{ ...b, ...eintrag }] : [];
  });
}

async function vermerke(vatReturnId: string, q: Db | Tx) {
  const v = ustAenderungVermerke;
  const rows = await q.select().from(v).where(eq(v.vatReturnId, vatReturnId)).orderBy(v.createdAt);
  return new Map(rows.map((r) => [r.journalEntryId, r.erledigt ? { begruendung: r.begruendung, am: r.createdAt } : null]));
}

const summe = (buchungen: readonly Pick<BuchungMitKennzahlen, "kennzahlen">[], feld: JournalKennzahl) => buchungen.reduce((s, b) => s + b.kennzahlen[feld], 0);

/** Unterschiede der Meldung, die `buchungen` nicht erklären; eine Rundung auf volle Euro zählt nicht */
function unerklaert(abweichungen: readonly GesendetAbweichung[], buchungen: readonly Pick<BuchungMitKennzahlen, "kennzahlen">[]): Kennzahlbetrag[] {
  return FELDER.flatMap((feld) => {
    const a = abweichungen.find((x) => x.feld === `Kz ${kurz(feld)}`);
    const rest = a ? a.journal - a.gesendet - summe(buchungen, feld) : 0;
    return Math.abs(rest) >= (IN_CENT.has(feld) ? 1 : 100) ? [{ kz: kurz(feld), betrag: rest }] : [];
  });
}

async function meldungLaden(year: number, nur: VatPeriod | undefined, q: Db | Tx) {
  const meldungen = await gesendete(year, nur, q);
  const abweichungen = meldungen.length > 0 ? await gesendeteAbweichungen([year], q, nur) : [];
  const result = [];
  for (const { id, year: jahr, month, sentAt } of meldungen) {
    const period = { year: jahr, month };
    const eigene = abweichungen.filter((a) => periodKey(a.period) === periodKey(period));
    const buchungen = await spaetereBuchungen(period, sentAt!, q);
    if (buchungen.length === 0 && eigene.length === 0) continue;
    result.push({ period, vatReturnId: id, gesendetAm: sentAt!, buchungen, abweichungen: eigene, erledigt: await vermerke(id, q) });
  }
  return result;
}

/** Je gesendeter Voranmeldung eines Jahres (oder nur eines Zeitraums), was sich seither geändert hat, neueste Buchung zuerst */
export async function aenderungenNachMeldung(year: number, nur?: VatPeriod, q: Db | Tx = db): Promise<GeaenderteMeldung[]> {
  const meldungen = await meldungLaden(year, nur, q);
  const herkunft = await herkunftVerweise(meldungen.flatMap((m) => m.buchungen));
  return meldungen.map(({ period, vatReturnId, gesendetAm, buchungen, abweichungen, erledigt }) => ({
    period,
    vatReturnId,
    gesendetAm,
    aenderungen: buchungen
      .map((b) => ({
        entryId: b.id,
        tag: b.tag,
        datum: b.datum,
        gebuchtAm: b.gebuchtAm,
        text: buchungstext(b.text),
        sourceType: b.sourceType,
        sourceId: b.sourceId,
        ...herkunft(b),
        kennzahlen: FELDER.filter((feld) => b.kennzahlen[feld] !== 0).map((feld) => ({ kz: kurz(feld), betrag: b.kennzahlen[feld] })),
        steuer: kz83WieGebucht({ ...b.kennzahlen, kz39: 0, kz64: 0 }),
        erledigt: erledigt.get(b.id) ?? null,
      }))
      .sort((a, b) => b.gebuchtAm.getTime() - a.gebuchtAm.getTime()),
    ohneBuchung: unerklaert(abweichungen, buchungen),
  }));
}

/** Kennzahlen eines gemeldeten Zeitraums, die abweichen und weder erledigt noch erklärt sind, als „Kz 81“ */
export async function ungeklaerteKennzahlen(period: VatPeriod, q: Db | Tx = db): Promise<string[]> {
  const [meldung] = await meldungLaden(period.year, period, q);
  if (!meldung) return [];
  const { buchungen, abweichungen, erledigt } = meldung;
  if (buchungen.length === 0 || !buchungen.some((b) => erledigt.get(b.id))) return abweichungen.map((a) => a.feld);
  const offen = unerklaert(
    abweichungen,
    buchungen.filter((b) => erledigt.get(b.id)),
  ).map((k) => `Kz ${k.kz}`);
  return offen.length > 0 ? abweichungen.map((a) => a.feld).filter((feld) => feld === "Kz 83" || offen.includes(feld)) : [];
}

export const aenderungErledigtSchema = z
  .object({ vatReturnId: z.uuid(), entryIds: z.array(z.uuid()).min(1).max(500), erledigt: z.boolean(), begruendung: z.string().trim().max(500).default("") })
  .refine((v) => !v.erledigt || v.begruendung !== "", { message: "Gib eine Begründung an.", path: ["begruendung"] });

/** Vermerkt Buchungen als erledigt oder nimmt das zurück; beides bleibt nachlesbar */
export async function aenderungVermerken(actor: string, { vatReturnId, entryIds, erledigt, begruendung }: z.output<typeof aenderungErledigtSchema>) {
  await withActor(actor, async (tx) => {
    const r = schema.vatReturns;
    const e = schema.journalEntries;
    const [meldung] = await tx
      .select({ sentAt: r.sentAt })
      .from(r)
      .where(and(eq(r.id, vatReturnId), eq(r.status, "sent")));
    const buchungen = meldung?.sentAt
      ? await tx
          .select({ id: e.id })
          .from(e)
          .where(and(inArray(e.id, entryIds), gt(e.createdAt, meldung.sentAt)))
      : [];
    if (buchungen.length !== new Set(entryIds).size) throw new VatError("Diese Buchung kam nicht nach der Voranmeldung. Lade die Seite neu.");
    await tx
      .insert(ustAenderungVermerke)
      .values(buchungen.map((b) => ({ vatReturnId, journalEntryId: b.id, erledigt, begruendung: erledigt ? begruendung : "", createdBy: actor })));
  });
}
