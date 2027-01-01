import {
  bareinnahmeAnteil,
  type Cents,
  EU_SCHWELLE,
  EU_ZIELLAENDER,
  euSchwelle,
  euSchwelleUeberschritten,
  type EuRechnung,
  formatEuro,
  kalenderjahr,
  kalenderjahrZeitraum,
  kategorieAnteil,
  landName,
  type OssDirekt,
  ossGiltAm,
  ossLeistungstagFehler,
} from "@haben/core";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { euVerkaeufe } from "../../../db/openbuch/oss.ts";
import { ladeOssWechsel } from "../../stammdaten/index.ts";
import { euSchwellenStand } from "../eu-schwelle.ts";
import { InvoiceError } from "../invoice-error.ts";

/*
 * Verkäufe ohne Rechnung mit deutscher Umsatzsteuer, vom Marktplatz oder Zahlungsdienstleister, vom Bankkonto und aus der Kasse.
 * Ging Ware oder Digitales an einen Privatkunden in einem anderen EU-Land, zählt der Verkauf zur Schwelle von 10.000 €
 * (packages/core/src/eu-schwelle.ts). Das Land steht nicht in der Zahlung: OpenBuch fragt danach. Die Antwort ist eine Angabe zur
 * Buchung und ändert nichts an ihr. Bar über den Tresen verkauft wird in Deutschland geliefert (§ 3 Abs. 7 UStG), auf dem
 * Bankkonto kennt man den Kunden; dort fragt OpenBuch deshalb nicht, nimmt die Angabe aber an.
 */

export interface EuVerkauf {
  quelle: "bank" | "kasse";
  /** Zuordnung oder Zeile im Kassenbuch */
  id: string;
  /** Umsatz am Bankkonto; null in der Kasse */
  transactionId: string | null;
  /** Bankkonto; null in der Kasse */
  kontoId: string | null;
  konto: string;
  /** Marktplatz, Shop oder Zahlungsdienstleister: Fehlt das Land, ist es zu klären */
  fragt: boolean;
  /** Tag der Zahlung */
  datum: string;
  kunde: string;
  text: string;
  netto: Cents;
  /** Die Antwort; null, solange sie fehlt */
  antwort: { land: string | null; leistungstag: string } | null;
}

const antwortAus = (z: { beantwortet: string | null; land: string | null; leistungstag: string | null }): EuVerkauf["antwort"] =>
  z.beantwortet === null ? null : { land: z.land, leistungstag: z.leistungstag! };

const antwortFelder = { beantwortet: euVerkaeufe.id, land: euVerkaeufe.land, leistungstag: euVerkaeufe.leistungstag };

/** Alle Verkäufe mit Leistung in diesem Zeitraum, neueste zuerst; aufgehobene und stornierte zählen nicht */
export async function euVerkaeufeOhneRechnung(
  { von = "2000-01-01", bis = "9999-12-31", ids, mitLand = false }: { von?: string; bis?: string; ids?: readonly string[]; mitLand?: boolean },
  q: Db | Tx = db,
): Promise<EuVerkauf[]> {
  const { allocations: a, bankTransactions: b, bankAccounts: k, cashEntries: c } = schema;
  const zahlungstag = sql<string>`coalesce(${a.date}, ${b.bookingDate})`;
  const bankTag = sql<string>`coalesce(${euVerkaeufe.leistungstag}, ${zahlungstag})`;
  const bank = await q
    .select({
      id: a.id,
      transactionId: b.id,
      kontoId: k.id,
      konto: k.name,
      provider: k.provider,
      amount: a.amount,
      satz: a.taxRate,
      datum: sql<string>`${zahlungstag}::text`,
      kunde: b.counterpartyName,
      text: b.purpose,
      ...antwortFelder,
    })
    .from(a)
    .innerJoin(b, eq(b.id, a.transactionId))
    .innerJoin(k, eq(k.id, b.bankAccountId))
    .leftJoin(euVerkaeufe, eq(euVerkaeufe.allocationId, a.id))
    .where(
      and(
        eq(a.kind, "kategorie"),
        eq(a.category, "erloese"),
        gt(a.taxRate, 0),
        isNull(a.reversesId),
        sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
        gte(bankTag, von),
        lte(bankTag, bis),
        ids && inArray(a.id, [...ids]),
        mitLand ? isNotNull(euVerkaeufe.land) : undefined,
      ),
    );
  const kassenTag = sql<string>`coalesce(${euVerkaeufe.leistungstag}, ${c.date})`;
  const kasse = await q
    .select({ id: c.id, amount: c.amount, satz: c.taxRate, datum: c.date, text: c.text, ...antwortFelder })
    .from(c)
    .leftJoin(euVerkaeufe, eq(euVerkaeufe.cashEntryId, c.id))
    .where(
      and(
        eq(c.kind, "einnahme"),
        eq(c.taxTreatment, "regulaer"),
        gt(c.taxRate, 0),
        isNull(c.reversesId),
        sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`,
        gte(kassenTag, von),
        lte(kassenTag, bis),
        ids && inArray(c.id, [...ids]),
        mitLand ? isNotNull(euVerkaeufe.land) : undefined,
      ),
    );
  return [
    ...bank.map(
      ({ amount, satz, provider, beantwortet, land, leistungstag, ...z }): EuVerkauf => ({
        ...z,
        quelle: "bank",
        fragt: provider !== null,
        netto: kategorieAnteil({ kategorie: "erloese", steuersatz: satz! }, amount).base,
        antwort: antwortAus({ beantwortet, land, leistungstag }),
      }),
    ),
    ...kasse.map(
      ({ amount, satz, beantwortet, land, leistungstag, text, ...z }): EuVerkauf => ({
        ...z,
        ...{ quelle: "kasse", transactionId: null, kontoId: null, konto: "Kasse", fragt: false, kunde: "", text },
        netto: bareinnahmeAnteil({ behandlung: "regulaer", steuersatz: satz! }, amount).base,
        antwort: antwortAus({ beantwortet, land, leistungstag }),
      }),
    ),
  ].toSorted((x, y) => y.datum.localeCompare(x.datum) || x.id.localeCompare(y.id));
}

/** Verkäufe an Privatkunden im EU-Ausland, in der Form der Rechnungen für die Schwelle */
export const alsEuRechnung = ({ quelle, id, transactionId, datum, kunde, text, netto, antwort }: EuVerkauf): EuRechnung[] =>
  antwort?.land
    ? [
        {
          ...{ quelle, id: transactionId ?? id, nummer: formatDate(datum), kunde: kunde || text, land: antwort.land, leistungstag: antwort.leistungstag },
          ...{ netto, einordnung: "schwelle", ohneErsatz: null },
        },
      ]
    : [];

/** Zahlungen vom Marktplatz oder Zahlungsdienstleister, bei denen das Land fehlt; je Konto, das größte zuerst */
export interface EuOhneLand {
  konten: { kontoId: string; konto: string; anzahl: number; netto: Cents }[];
  anzahl: number;
  netto: Cents;
}

/** Verkäufe des Jahres und des Vorjahres: Auch ein Vorjahr über der Schwelle entscheidet */
export const euVerkaeufeJahr = (jahr: number, q: Db | Tx = db): Promise<EuVerkauf[]> =>
  euVerkaeufeOhneRechnung({ von: kalenderjahrZeitraum(jahr - 1).von, bis: kalenderjahrZeitraum(jahr).bis }, q);

export async function euOhneLand(jahr: number, q: Db | Tx = db): Promise<EuOhneLand> {
  const offen = (await euVerkaeufeJahr(jahr, q)).filter((v) => v.fragt && !v.antwort);
  const summe = (liste: EuVerkauf[]) => liste.reduce((s, v) => s + v.netto, 0);
  const konten = [...new Set(offen.map((v) => v.kontoId!))].map((kontoId) => {
    const liste = offen.filter((v) => v.kontoId === kontoId);
    return { kontoId, konto: liste[0]!.konto, anzahl: liste.length, netto: summe(liste) };
  });
  return { konten: konten.toSorted((x, y) => y.anzahl - x.anzahl), anzahl: offen.length, netto: summe(offen) };
}

const zielland = z.string().refine((land) => EU_ZIELLAENDER.includes(land), "Dieses Land gehört nicht zu den anderen EU-Ländern.");

export const euVerkaeufeSchema = z.object({
  bank: z.array(z.uuid()).max(5_000),
  kasse: z.array(z.uuid()).max(5_000),
  /** null: zählt nicht, also Deutschland, ein Unternehmen oder ein Land außerhalb der EU */
  land: zielland.nullable(),
  /** Leer: der Tag der Zahlung */
  leistungstag: z.iso.date().nullable().default(null),
  /** Für Erstattungen unter den Zeilen: der Tag des ursprünglichen Verkaufs, dessen Jahr sie mindern */
  erstattungstag: z.iso.date().nullable().default(null),
});

/** Trägt das Land nach oder berichtigt es; die Buchungen bleiben, wie sie sind. Zweimal dasselbe ändert nichts */
export async function setzeEuVerkaeufe(actor: string, raw: z.input<typeof euVerkaeufeSchema>): Promise<{ anzahl: number }> {
  const { bank, kasse, land, leistungstag, erstattungstag } = euVerkaeufeSchema.parse(raw);
  return withActor(actor, async (tx) => {
    // Nur Verkäufe, für die die Angabe zählt; was inzwischen aufgehoben ist, fällt still heraus
    const verkaeufe = await euVerkaeufeOhneRechnung({ ids: [...bank, ...kasse] }, tx);
    if (verkaeufe.length === 0) throw new InvoiceError("Diese Verkäufe gibt es nicht mehr. Lade die Seite neu.");
    for (const v of verkaeufe) {
      // Der Tag einer Erstattung sagt nicht, wann verkauft wurde: Er wird erfragt, bevor sie zählt
      const erstattung = v.netto < 0 && land !== null;
      const angegeben = (erstattung ? erstattungstag : null) ?? leistungstag ?? (erstattung && !v.antwort?.land ? null : v.antwort?.leistungstag);
      if (erstattung && !angegeben)
        throw new InvoiceError("Darunter ist eine Erstattung. Gib den Tag des ursprünglichen Verkaufs an: Sie mindert das Jahr, in dem du geliefert hast.", {
          felder: ["erstattungstag"],
        });
      const tag = angegeben ?? v.datum;
      const fehler = ossLeistungstagFehler(tag, v.datum);
      if (fehler) throw new InvoiceError(fehler, { felder: ["leistungstag"] });
      await schreibeEuVerkauf(tx, v.quelle === "bank" ? { allocationId: v.id } : { cashEntryId: v.id }, { land, leistungstag: tag });
    }
    return { anzahl: verkaeufe.length };
  });
}

async function schreibeEuVerkauf(tx: Tx, an: { allocationId: string } | { cashEntryId: string }, antwort: { land: string | null; leistungstag: string }) {
  const { land, leistungstag } = antwort;
  await tx
    .insert(euVerkaeufe)
    .values({ ...an, land, leistungstag })
    .onConflictDoUpdate({
      target: "allocationId" in an ? euVerkaeufe.allocationId : euVerkaeufe.cashEntryId,
      set: { land, leistungstag, updatedAt: sql`now()` },
      setWhere: sql`(${euVerkaeufe.land}, ${euVerkaeufe.leistungstag}) is distinct from (${land}::text, ${leistungstag}::date)`,
    });
}

/**
 * Land gleich beim Buchen einer Zahlung oder Bareinnahme. Gilt am Tag der Leistung schon die Steuer des Ziellands oder
 * überschreitet der Verkauf die Schwelle, wäre die deutsche Steuer falsch: Dann lehnt OpenBuch die Buchung ab.
 */
export async function merkeEuVerkauf(
  tx: Tx,
  an: { allocationId: string } | { cashEntryId: string },
  { land, leistungstag }: OssDirekt,
  zahlungstag: string,
  netto: Cents,
): Promise<void> {
  const gewaehlt = zielland.safeParse(land);
  if (!gewaehlt.success) throw new InvoiceError(gewaehlt.error.issues[0]!.message);
  const fehler = ossLeistungstagFehler(leistungstag, zahlungstag);
  if (fehler) throw new InvoiceError(fehler);
  // Eine Erstattung gehört zum alten Verkauf und seiner Steuer
  if (netto > 0) await pruefeDeutscheSteuer(tx, { land, leistungstag }, netto);
  await schreibeEuVerkauf(tx, an, { land, leistungstag });
}

async function pruefeDeutscheSteuer(tx: Tx, { land, leistungstag }: OssDirekt, netto: Cents): Promise<void> {
  const kategorie = "Buche den Verkauf auf „EU: Ware an Privatkunden mit Steuer des Ziellands“ oder die passende digitale Leistung.";
  if (ossGiltAm(await ladeOssWechsel(tx), leistungstag))
    throw new InvoiceError(`Am ${formatDate(leistungstag)} gilt für Privatkunden in ${landName(land)} schon die Umsatzsteuer dort. ${kategorie}`);
  const jahr = kalenderjahr(leistungstag);
  // Es zählt, was bis zu diesem Tag geliefert war: Ein späterer Verkauf über der Schwelle ändert die Steuer eines früheren nicht
  const { rechnungen } = await euSchwellenStand(jahr, tx);
  const { vorjahr, laufend } = euSchwelle(
    rechnungen.filter((r) => r.leistungstag <= leistungstag),
    jahr,
  );
  if (!euSchwelleUeberschritten({ vorjahr: vorjahr.schwelle, laufend: laufend.schwelle }, netto)) return;
  throw new InvoiceError(
    `${vorjahr.schwelle > EU_SCHWELLE ? `Deine Umsätze an Privatkunden in anderen EU-Ländern lagen ${jahr - 1}` : `Mit diesem Verkauf liegen deine Umsätze an Privatkunden in anderen EU-Ländern ${jahr}`} über ${formatEuro(EU_SCHWELLE)}. Darüber gilt die Umsatzsteuer im Land des Kunden: Trag den Wechsel unter Umsatzsteuer › One-Stop-Shop ein. ${kategorie}`,
  );
}
