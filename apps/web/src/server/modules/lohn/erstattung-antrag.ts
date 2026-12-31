import {
  ARBEITGEBERANTEIL,
  type ArbeitgeberanteilRegel,
  type Cents,
  datumText,
  ERSTATTUNG_ARTEN,
  erstattungAbschnitte,
  erstattungRechnen,
  formatEuro,
  gemeinsameAbschnitte,
  inBasisPoints,
  inCents,
  type Kontenrahmen,
  LOHNBUERO_KONTEN,
  lohnStornoBuchung,
  kalenderjahr,
  monatsgrenzen,
  monatsname,
  type OffeneErstattung,
  offenVonNeu,
} from "@haben/core";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { erstattungsantraege } from "../../db/openbuch/abwesenheiten.ts";
import { datumGesperrt, openBooks, post } from "../buchhaltung/index.ts";
import { bescheinigungBetrieb, werteblatt } from "./bescheinigung-blaetter.ts";
import { lohnverbindlichkeitSaldo } from "./buchung.ts";
import { LohnError } from "./employees.ts";
import { type Antrag, erstattungen, erstattungVon } from "./erstattung.ts";

/*
 * Gestellte Erstattungsanträge: Mit dem Vermerk bucht OpenBuch die Forderung gegen die Krankenkasse, der Bankabgleich gleicht sie mit
 * dem Eingang aus. Verrechnet die Kasse mit den Beiträgen, mindert die Forderung deren Verbindlichkeit.
 */

export const antragSchema = z.object({
  abwesenheitId: z.uuid(),
  monat: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  beantragtAm: z.iso.date("Trag den Tag des Antrags ein."),
  fortgezahlt: inCents(z.number({ error: "Der fortgezahlte Lohn fehlt." }).int().min(1, "Der fortgezahlte Lohn fehlt.").max(1_000_000_00)),
  regel: z.enum(Object.keys(ARBEITGEBERANTEIL) as [ArbeitgeberanteilRegel, ...ArbeitgeberanteilRegel[]]),
  pauschalsatz: inBasisPoints(z.number().int().min(0).max(50_00)).default(0),
  satz: inBasisPoints(z.number().int().min(1, "Der Erstattungssatz fehlt.").max(100_00, "Mehr als 100 % erstattet keine Kasse.")),
  begrenzt: z.boolean().default(false),
  /** Was die Kasse nach dem Portal erstattet, wenn es vom gerechneten Betrag abweicht */
  betrag: inCents(z.number().int().min(1).max(1_000_000_00)).nullable().default(null),
  gutschrift: z.boolean().default(false),
});

const text = (a: Pick<Antrag, "umlage">, monatName: string, name: string) => `Lohn ${monatName} · Erstattung ${a.umlage.toUpperCase()} · ${name}`;

const monatVon = (a: Pick<Antrag, "monat">) => monatsname(kalenderjahr(a.monat), Number(a.monat.slice(5, 7)));

type Books = Awaited<ReturnType<typeof openBooks>>;

/** Der Monat der Abrechnung, solange er offen ist, sonst der Tag des Vermerks */
async function buchungstag(tx: Tx, books: Books, monat: string, sonst: string): Promise<string> {
  const { letzter } = monatsgrenzen(kalenderjahr(`${monat}-01`), Number(monat.slice(5, 7)));
  return (await datumGesperrt(tx, books, letzter)) ? sonst : letzter;
}

const zeilen = (kr: Kontenrahmen, soll: "aagForderung" | "sozialversicherung", haben: "aagErstattung" | "aagForderung", betrag: Cents) => [
  { account: LOHNBUERO_KONTEN[kr][soll], debit: betrag, credit: 0, taxCode: null },
  { account: LOHNBUERO_KONTEN[kr][haben], debit: 0, credit: betrag, taxCode: null },
];

export async function vermerkeAntrag(actor: string, input: z.input<typeof antragSchema>, heute: string): Promise<{ id: string }> {
  const { abwesenheitId, monat, beantragtAm, betrag, gutschrift, ...v } = antragSchema.parse(input);
  if (beantragtAm > heute) throw new LohnError("Der Tag des Antrags liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    const s = await erstattungVon(tx, abwesenheitId, monat, heute);
    if (!s) throw new LohnError("Für diesen Monat gibt es keine Erstattung mehr. Prüf die Abwesenheit und die Abrechnung.");
    if (s.antrag) throw new LohnError(`Der Antrag vom ${datumText(s.antrag.beantragtAm)} steht schon da.`);
    if (beantragtAm < s.von) throw new LohnError("Der Antrag kann nicht vor dem Zeitraum gestellt sein.");
    if (s.art !== "mutterschutz" && v.fortgezahlt > s.monatslohn) {
      throw new LohnError(`Im ${s.monatName} sind nur ${formatEuro(s.monatslohn)} laufender Lohn gezahlt. Mehr erstattet die Kasse nicht (§ 1 Abs. 1 AAG).`);
    }
    const gerechnet = erstattungRechnen(s, v.fortgezahlt, v);
    if (betrag === null && gerechnet.betrag === 0) {
      throw new LohnError(`Mit diesem Lohn und Satz ergibt der Antrag ${formatEuro(0)}. Prüf beides oder trag den Betrag ein, den die Kasse nennt.`);
    }
    const { umlage } = ERSTATTUNG_ARTEN[s.art];
    const [antrag] = await tx
      .insert(erstattungsantraege)
      .values({
        employeeId: s.employeeId,
        abwesenheitId,
        umlage,
        monat: `${monat}-01`,
        von: s.von,
        bis: s.bis,
        kasse: s.kasse.name,
        kasseBetriebsnummer: s.kasse.betriebsnummer,
        rechnung: { ...v, arbeitgeberanteil: gerechnet.arbeitgeberanteil },
        betrag: betrag ?? gerechnet.betrag,
        gutschrift,
        beantragtAm,
      })
      .returning();
    const books = await openBooks(tx);
    await post(tx, books, {
      date: await buchungstag(tx, books, monat, beantragtAm),
      description: text({ umlage }, s.monatName, s.name),
      sourceType: "lohn",
      sourceId: antrag!.id,
      lines: zeilen(books.kontenrahmen, "aagForderung", "aagErstattung", antrag!.betrag),
    });
    return { id: antrag!.id };
  });
}

async function gesperrterAntrag(tx: Tx, id: string): Promise<Antrag> {
  const [a] = await tx.select().from(erstattungsantraege).where(eq(erstattungsantraege.id, id)).for("update");
  if (!a || a.zurueckgenommenAm) throw new LohnError("Diesen Antrag gibt es nicht mehr.");
  return a;
}

/** Nimmt den Vermerk zurück, etwa wenn die Kasse ablehnt oder ein anderer Betrag kam, und bucht ihn aus */
export async function antragZuruecknehmen(actor: string, id: string, heute: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const a = await gesperrterAntrag(tx, id);
    const books = await openBooks(tx);
    const je = schema.journalEntries;
    const buchungen = await tx
      .select()
      .from(je)
      .where(and(eq(je.sourceType, "lohn"), eq(je.sourceId, a.id), isNull(je.reversesId)));
    for (const entry of buchungen) {
      const lines = await tx.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, entry.id));
      await post(tx, books, {
        date: (await datumGesperrt(tx, books, entry.date)) ? heute : entry.date,
        description: `Storno vom ${datumText(heute)}: ${entry.description}`,
        sourceType: "lohn",
        sourceId: a.id,
        reversesId: entry.id,
        lines: lohnStornoBuchung(lines.map((l) => ({ account: l.account, debit: l.debit, credit: l.credit, taxCode: null }))),
      });
    }
    await tx.update(erstattungsantraege).set({ zurueckgenommenAm: heute }).where(eq(erstattungsantraege.id, a.id));
  });
}

export const verrechnetSchema = z.object({ id: z.uuid(), am: z.iso.date("Trag den Tag der Gutschrift ein.") });

/** Die Kasse hat den Betrag dem Beitragskonto gutgeschrieben: Er mindert, was an sie zu zahlen ist */
export async function antragVerrechnet(actor: string, input: z.input<typeof verrechnetSchema>, heute: string): Promise<void> {
  const { id, am } = verrechnetSchema.parse(input);
  if (am > heute) throw new LohnError("Der Tag liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    const a = await gesperrterAntrag(tx, id);
    if (a.verrechnetAm) throw new LohnError(`Dieser Antrag ist schon seit dem ${datumText(a.verrechnetAm)} verrechnet.`);
    const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, a.employeeId));
    const books = await openBooks(tx);
    await post(tx, books, {
      date: am,
      description: `${text(a, monatVon(a), `${e!.vorname} ${e!.nachname}`)}, verrechnet`,
      sourceType: "lohn",
      sourceId: a.id,
      lines: zeilen(books.kontenrahmen, "sozialversicherung", "aagForderung", a.betrag),
    });
    await tx.update(erstattungsantraege).set({ verrechnetAm: am }).where(eq(erstattungsantraege.id, id));
  });
}

export type ErstattungStatus = "offen" | "beantragt" | "erhalten";

/** Welche Anträge noch offen sind: Der Saldo der Forderung gehört den jüngsten */
export async function offeneAntraege(q: Db | Tx = db): Promise<Map<string, { antrag: Antrag; offen: Cents }>> {
  const [firma] = await q.select({ kontenrahmen: schema.company.kontenrahmen }).from(schema.company);
  if (!firma) return new Map();
  const antraege = await q
    .select()
    .from(erstattungsantraege)
    .where(and(isNull(erstattungsantraege.zurueckgenommenAm), isNull(erstattungsantraege.verrechnetAm)))
    .orderBy(desc(erstattungsantraege.beantragtAm), desc(erstattungsantraege.createdAt));
  const saldo = -(await lohnverbindlichkeitSaldo(q, LOHNBUERO_KONTEN[firma.kontenrahmen].aagForderung, firma.kontenrahmen));
  const { offen } = offenVonNeu(
    saldo,
    antraege.map((a) => a.betrag),
  );
  return new Map(antraege.map((antrag, i) => [antrag.id, { antrag, offen: offen[i]! }]));
}

/** Für den Bankabgleich: was die Kassen noch überweisen */
export async function offeneErstattungen(): Promise<OffeneErstattung[]> {
  return [...(await offeneAntraege()).values()]
    .filter(({ antrag, offen }) => offen > 0 && !antrag.gutschrift)
    .map(({ antrag, offen }) => ({ betrag: offen, kasse: antrag.kasse, umlage: antrag.umlage, monat: monatVon(antrag) }));
}

/** Seite Lohn › Erstattungen */
export async function erstattungenSeite(heute: string) {
  const [alle, offene] = [await erstattungen(db, heute), await offeneAntraege()];
  return {
    heute,
    zeilen: alle.map((s) => ({ ...s, status: status(s.antrag, offene) })),
  };
}

const status = (a: Antrag | null, offene: Awaited<ReturnType<typeof offeneAntraege>>): ErstattungStatus =>
  a === null ? "offen" : (offene.get(a.id)?.offen ?? 0) > 0 ? "beantragt" : "erhalten";

/** Eine Erstattung mit Antrag, Status und den Werten für das SV-Meldeportal */
export async function erstattungSeite(abwesenheitId: string, monat: string, heute: string) {
  const s = await erstattungVon(db, abwesenheitId, monat, heute);
  if (!s) return null;
  const { person, ...rest } = s;
  return { ...rest, heute, status: status(s.antrag, await offeneAntraege()), gemeinsam: gemeinsameAbschnitte(person, await bescheinigungBetrieb()) };
}

/** Das Blatt zu einem gestellten Antrag, mit den Werten, die ihm zugrunde lagen */
export async function erstattungPdf(abwesenheitId: string, monat: string, heute: string) {
  const s = await erstattungSeite(abwesenheitId, monat, heute);
  if (!s?.antrag) return null;
  const { rechnung, betrag } = s.antrag;
  const abschnitte = erstattungAbschnitte({ ...s.basis, ...erstattungRechnen(s, rechnung.fortgezahlt, rechnung), ...rechnung, betrag });
  const titel = `Erstattung ${ERSTATTUNG_ARTEN[s.art].umlage.toUpperCase()} ${s.monatName}`;
  return { ...(await werteblatt(titel, s.name, [...s.gemeinsam, ...abschnitte], heute)), employeeId: s.employeeId };
}

/** Für die Seite Lohn: was sich noch beantragen lässt, als ein Satz; null ohne */
export async function erstattungHinweis(heute: string): Promise<{ anzahl: number; text: string } | null> {
  const offen = (await erstattungen(db, heute)).filter((s) => s.antrag === null);
  if (offen.length === 0) return null;
  const betrag = offen.reduce((n, s) => n + (s.betrag ?? 0), 0);
  return {
    anzahl: offen.length,
    text: `Die Krankenkasse erstattet dir ${betrag > 0 ? `etwa ${formatEuro(betrag)}` : "Lohn"} für ${offen.length === 1 ? "eine Abwesenheit" : `${offen.length} Zeiträume`}.`,
  };
}
