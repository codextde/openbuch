import {
  type Antwort,
  type BankAbgang,
  type Cents,
  compactIban,
  DIRECT_BOOKING_TEXT,
  kategorieAnzeige,
  providerMatcher,
  type Sammelabbuchung,
  transactionHasReference,
  type Zugehoerigkeit,
  zahlungenZuBelegen,
} from "@haben/core";
import { eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { bankAccountIncludedSql, bankAusgeblendetSql, bankDuplicateConfirmedSql, bankNeutralizedSql } from "../../../db/bank-open.ts";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { belegUmsatz, umsatzBeleg, umsatzGlaeubiger as g } from "../../../db/openbuch/bankabgleich.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { bezahlteBelegeZu, type GeladenerBeleg, gebuchteDaneben, wartendeBelege } from "./belege-zur-zahlung.ts";

/*
 * Welche Abbuchung zu welchem Beleg gehört, mit den Daten von jetzt. Entschieden wird in @haben/core (zahlung-zum-beleg.ts); der
 * Bankabgleich fragt hier vom Umsatz aus, die Überweisungen und das Buchen vom Beleg aus, und beide bekommen dieselbe Antwort.
 */

export interface BelegDerZahlung {
  documentId: string;
  name: string;
  nummer: string;
  gebucht: boolean;
}

export interface ZahlungZumBeleg extends Omit<Zugehoerigkeit, "belege"> {
  belege: BelegDerZahlung[];
  /**
   * wartet: Ihr Beleg ist noch nicht gebucht, bei mehreren zusammen: nicht alle. fragt: ebenso, aber nur wahrscheinlich ihr Beleg;
   * eine Summe für mehrere Belege fragt auch, wenn alle gebucht sind. doppelt: Ihr Beleg ist schon bezahlt. Sonst geht alles seinen
   * gewohnten Weg
   */
  stand: "wartet" | "fragt" | "doppelt" | null;
}

const t = schema.bankTransactions;

/** Kategorien und einfache Buchungsarten, von denen eine Abbuchung zu einem Beleg umziehen kann; alles andere ist eine eigene Schuld */
export const UMHAENGBAR = ["kategorie", "aufladung", "gebuehren", "privat", "spende", "zuKlaeren", "mahngebuehrGezahlt", "verzugszinsGezahlt"] as const;

/** Was von der Abbuchung noch zu einem Beleg gehören kann: alles außer dem, was Rechnungen, Belege, Löhne und Ähnliches schon belegen */
// Als Text: In der Spaltenliste schreibt drizzle nur "id", das träfe in der Unterabfrage z.id
const FREI = sql<Cents>`(-${t.amount} + coalesce((select sum(z.amount) from allocations z where z.transaction_id = ${sql.raw("bank_transactions.id")} and z.kind not in ${[...UMHAENGBAR]}), 0))`;

async function gelesen(betrag: SQL<Cents>, bedingung: SQL, q: Db | Tx): Promise<BankAbgang[]> {
  const rows = await q
    .select({
      ...{ id: t.id, tag: t.bookingDate, kontoId: t.bankAccountId, name: t.counterpartyName, iban: t.counterpartyIban },
      ...{ purpose: t.purpose, bankReference: t.bankReference, endToEndId: t.endToEndId, betrag, glaeubiger: g.glaeubigerId },
    })
    .from(t)
    .leftJoin(g, eq(g.transactionId, t.id))
    .where(bedingung);
  const k = schema.bankAccounts;
  const dienste = (
    await q.select({ provider: k.provider }).from(k).where(sql`${k.provider} is not null and ${k.excludedAt} is null and ${k.closedOn} is null`)
  ).flatMap((konto) => providerMatcher(konto) ?? []);
  return rows
    .filter((r) => r.betrag > 0)
    .map((r) => ({
      ...r,
      iban: compactIban(r.iban ?? "") || null,
      eigenerDienst: dienste.some((passt) => passt({ counterpartyName: r.name, purpose: r.purpose })),
    }));
}

/** `auch`: diese in jedem Fall */
async function abgaenge(
  belege: readonly GeladenerBeleg[],
  { sammelsummen, auch }: { sammelsummen: readonly Cents[]; auch: readonly string[] },
  q: Db | Tx,
): Promise<BankAbgang[]> {
  const ab = belege.map((b) => b.ab).sort()[0] ?? null;
  const summen = [...sammelsummen, ...belege.flatMap((b) => [...b.betraege, ...b.ueberweisungen.map((u) => u.betrag)])];
  const ibans = belege.flatMap((b) => b.ibans);
  const glaeubiger = belege.flatMap((b) => b.glaeubiger ?? []);
  const infrage = or(
    glaeubiger.length > 0 ? inArray(g.glaeubigerId, [...new Set(glaeubiger)]) : undefined,
    ibans.length > 0 ? sql`upper(replace(coalesce(${t.counterpartyIban}, ''), ' ', '')) in ${[...new Set(ibans)]}` : undefined,
    summen.length > 0 ? sql`-${t.amount} in ${[...new Set(summen)]}` : undefined,
    sql`${t.endToEndId} like 'HABEN-%' or ${t.purpose} like '%HABEN-%'`,
    sql`exists (select 1 from openbuch_umsatz_beleg o where o.transaction_id = ${t.id}) or exists (select 1 from openbuch_beleg_umsatz h where h.transaction_id = ${t.id})`,
  );
  return gelesen(
    FREI.mapWith(Number),
    sql`${t.amount} < 0 and ((${t.bookingDate} >= ${ab}::date - 90 and (${infrage})) ${auch.length > 0 ? sql`or ${inArray(t.id, [...auch])}` : sql``}) and ${bankAccountIncludedSql("bank_transactions.bank_account_id")}
        and not ${bankNeutralizedSql} and not ${bankDuplicateConfirmedSql} and not ${bankAusgeblendetSql}`,
    q,
  );
}

/**
 * Alle Abbuchungen über die Beträge dieser, gleich wie sie gebucht sind: Erst neben ihnen zeigt sich, ob dieselbe Nummer jeden Monat
 * kommt. Was als Forderung an den Lieferanten zurückkommen soll, war keine Rate.
 */
const daneben = (ids: readonly string[], q: Db | Tx): Promise<BankAbgang[]> =>
  gelesen(
    sql<Cents>`-${t.amount}`.mapWith(Number),
    sql`${t.amount} in (select x.amount from bank_transactions x where x.id in ${[...ids]}) and ${t.amount} < 0
      and not ${bankNeutralizedSql} and not ${bankDuplicateConfirmedSql} and not exists (select 1 from openbuch_posten p where p.id = ${t.id})`,
    q,
  );

/** Aufträge mit mehreren Überweisungen, die die Bank als eine Summe abbuchen kann: Keine ihrer Referenzen steht im Kontoauszug */
async function sammler(belege: readonly GeladenerBeleg[], ohne: string | undefined, q: Db | Tx): Promise<Sammelabbuchung[]> {
  const zu = new Map(belege.flatMap((b) => b.ueberweisungen.filter((u) => !u.gefunden).map((u) => [u.referenz, b.id] as const)));
  if (zu.size === 0) return [];
  const rows = await q.execute<{ konto: string; summe: string; ab: string; referenzen: string[] }>(sql`
    select t.bank_account_id as konto, sum(p.betrag) as summe, greatest(p.ausfuehrung, (t.created_at at time zone 'Europe/Berlin')::date) as ab,
           coalesce(array_agg(p.end_to_end_id) filter (where p.document_id is not null), '{}') as referenzen
      from openbuch_ueberweisung_posten p join sepa_transfers t on t.id = p.transfer_id
     where p.transfer_id in (select i.transfer_id from sepa_transfer_items i where i.end_to_end_id in ${[...zu.keys()]}) and ${ohne ? sql`t.id <> ${ohne}` : sql`true`}
       and not coalesce((select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = p.end_to_end_id order by v.created_at desc limit 1), false)
     group by t.id, p.ausfuehrung having count(*) > 1`);
  return rows
    .filter((r) => r.referenzen.length > 0 && r.referenzen.every((ref) => zu.has(ref)))
    .map((r) => ({ kontoId: r.konto, summe: Number(r.summe), ab: r.ab, belege: [...new Set(r.referenzen.map((ref) => zu.get(ref)!))] }));
}

/**
 * Was eine Person dazu gesagt hat: je Abbuchung und Beleg, und welche Belege trotz gleichen Aussehens zwei Rechnungen sind. Einen Beleg
 * über denselben Betrag an der Abbuchung hochzuladen heißt auch Ja
 */
async function gesagtes(
  belege: readonly GeladenerBeleg[],
  gefunden: readonly BankAbgang[],
  q: Db | Tx,
): Promise<{ antworten: Antwort[]; verschiedene: [string, string][] }> {
  const o = umsatzBeleg;
  const ids = belege.map((b) => b.id);
  const antworten = await q.select({ abgang: o.transactionId, beleg: o.documentId, gehoert: o.gehoert }).from(o).where(inArray(o.documentId, ids));
  const paare = await q.execute<{ eine: string; andere: string }>(sql`
    select substr(eine, 7) as eine, substr(andere, 7) as andere from openbuch_zahlung_verschieden where eine like 'beleg:%' and andere like 'beleg:%'`);
  const h = belegUmsatz;
  const hochgeladen = await q.select({ abgang: h.transactionId, beleg: h.documentId }).from(h).where(inArray(h.documentId, ids));
  const passend = hochgeladen.filter(
    ({ abgang, beleg }) =>
      !antworten.some((x) => x.abgang === abgang && x.beleg === beleg) &&
      belege.some((b) => b.id === beleg && gefunden.some((a) => a.id === abgang && b.betraege.includes(a.betrag))),
  );
  antworten.push(...passend.map((x) => ({ ...x, gehoert: true })));
  return { antworten, verschiedene: paare.map((p) => [p.eine, p.andere]) };
}

function mitNamen({ art, belege, zusammen, bezahltAm }: Zugehoerigkeit, geladene: ReadonlyMap<string, GeladenerBeleg>): ZahlungZumBeleg | null {
  const gueltig = belege.flatMap((id) => {
    const b = geladene.get(id);
    return b && !b.erledigt ? [{ documentId: id, name: b.name, nummer: b.nummer, gebucht: b.gebucht }] : [];
  });
  if (gueltig.length === 0) return null;
  // Bei Ausfertigungen steht die gemeinte vorn
  if (zusammen) gueltig.sort((a, b) => a.nummer.localeCompare(b.nummer, "de", { numeric: true }));
  const ungebucht = zusammen ? gueltig.some((b) => !b.gebucht) : gueltig.every((b) => !b.gebucht);
  if (art === "doppelt") return { art, belege: gueltig, zusammen, stand: "doppelt", bezahltAm: bezahltAm! };
  const stand = art === "sicher" && ungebucht ? "wartet" : art === "wahrscheinlich" && (ungebucht || zusammen) ? "fragt" : null;
  return { art, belege: gueltig, zusammen, stand };
}

interface Lage {
  belege: ReadonlyMap<string, GeladenerBeleg>;
  abgaenge: readonly BankAbgang[];
  zu: Map<string, ZahlungZumBeleg>;
}

/** `gefragt`: Kommt keine dieser Abbuchungen infrage, ist nichts weiter zu laden; `auchBezahlte`: auch die Belege, die sie noch einmal bezahlen */
async function lage(
  wartende: readonly GeladenerBeleg[],
  { gefragt, ohne, auchBezahlte = true }: { gefragt?: ReadonlySet<string>; ohne?: string | undefined; auchBezahlte?: boolean },
  q: Db | Tx,
): Promise<Lage> {
  const nichts = { belege: new Map(), abgaenge: [], zu: new Map() };
  const offene = wartende.some((b) => !b.erledigt) ? wartende : [];
  const bezahlte = gefragt && auchBezahlte ? await bezahlteBelegeZu([...gefragt], q) : { belege: [], abgaenge: [] };
  if (offene.length + bezahlte.belege.length === 0) return nichts;
  const summen = await sammler(offene, ohne, q);
  const gefunden = await abgaenge(offene, { sammelsummen: summen.map((s) => s.summe), auch: bezahlte.abgaenge }, q);
  if (!gefunden.some((a) => !gefragt || gefragt.has(a.id))) return nichts;
  const alle = [...offene, ...(await gebuchteDaneben(offene, q, ohne)), ...bezahlte.belege];
  const belege = new Map(alle.map((b) => [b.id, b]));
  const vorwissen = {
    ...(await gesagtes(alle, gefunden, q)),
    sammler: summen,
    daneben: bezahlte.abgaenge.length > 0 ? await daneben(bezahlte.abgaenge, q) : [],
  };
  const zu = [...zahlungenZuBelegen(gefunden, alle, vorwissen)].flatMap(([id, z]) => {
    const mit = mitNamen(z, belege);
    return mit ? [[id, mit] as const] : [];
  });
  return { belege, abgaenge: gefunden, zu: new Map(zu) };
}

/** Vom Umsatz aus: zu welchen Belegen diese Abbuchungen gehören, solange nicht alle gebucht und bezahlt sind; ohne `auchBezahlte` fehlt „doppelt“ */
export async function belegeZuUmsaetzen(
  umsaetze: readonly { id: string; amount: Cents }[],
  q: Db | Tx = db,
  { auchBezahlte = true }: { auchBezahlte?: boolean } = {},
): Promise<Map<string, ZahlungZumBeleg>> {
  const gefragt = new Set(umsaetze.filter((u) => u.amount < 0).map((u) => u.id));
  return gefragt.size === 0 ? new Map() : (await lage(await wartendeBelege(q), { gefragt, auchBezahlte }, q)).zu;
}

export interface AbbuchungZumBeleg extends ZahlungZumBeleg {
  transactionId: string;
  tag: string;
  name: string;
  betrag: Cents;
  iban: string | null;
  /** Sie führt eine Überweisung zum Beleg aus, die dort schon als unterwegs zählt */
  eigeneUeberweisung: boolean;
  /** Wie sie gebucht ist, etwa „Bürobedarf (4930)“; null, solange sie offen ist */
  gebuchtAls: string | null;
}

/** Vom Beleg aus: welche Abbuchungen zu diesen Belegen gehören, offene und als Kategorie gebuchte; `ohne`: als gäbe es diesen Auftrag nicht */
export async function abbuchungenZuBelegen(ids: readonly string[], q: Db | Tx = db, ohne?: string): Promise<Map<string, AbbuchungZumBeleg[]>> {
  const ergebnis = new Map<string, AbbuchungZumBeleg[]>();
  if (ids.length === 0) return ergebnis;
  const { belege, abgaenge: gefunden, zu } = await lage(await wartendeBelege(q, { ids, ohne }), { ohne }, q);
  const gebucht = await gebuchtAls([...zu.keys()], q);
  for (const a of gefunden) {
    const z = zu.get(a.id);
    for (const { documentId } of z?.belege ?? []) {
      // Eine Zahlung zu viel gehört nicht zum Beleg
      if (!ids.includes(documentId) || z!.art === "doppelt") continue;
      const eigeneUeberweisung =
        z!.zusammen ||
        belege
          .get(documentId)!
          .ueberweisungen.some((u) => transactionHasReference(a, u.referenz) || (!u.gefunden && u.betrag === a.betrag && u.kontoId === a.kontoId));
      const eintrag = {
        ...z!,
        transactionId: a.id,
        tag: a.tag,
        name: a.name,
        betrag: a.betrag,
        iban: a.iban,
        eigeneUeberweisung,
        gebuchtAls: gebucht.get(a.id) ?? null,
      };
      ergebnis.set(
        documentId,
        [...(ergebnis.get(documentId) ?? []), eintrag].toSorted((x, y) => x.tag.localeCompare(y.tag)),
      );
    }
  }
  return ergebnis;
}

/** Je Umsatz die Kategorien und Buchungsarten, auf die er gebucht ist */
async function gebuchtAls(ids: readonly string[], q: Db | Tx): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const [a, o] = [schema.allocations, schema.ownAccounts];
  const rows = await q
    .select({ id: a.transactionId, kind: a.kind, kategorie: a.category, steuersatz: a.taxRate, konto: o.account, kontoName: o.name, eltern: o.parentCategory })
    .from(a)
    .leftJoin(o, sql`${o.id} = ${a.ownAccountId}`)
    .where(
      sql`${inArray(a.transactionId, [...ids])} and ${inArray(a.kind, [...UMHAENGBAR])} and ${a.reversesId} is null
        and not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
    )
    .orderBy(a.createdAt, a.id);
  const { kontenrahmen } = await loadCompany(q);
  const texte = new Map<string, string[]>();
  for (const r of rows) {
    const ownAccount = r.konto === null ? null : { id: "", account: r.konto, name: r.kontoName ?? "", parentCategory: r.eltern ?? "" };
    const text = r.kategorie
      ? kategorieAnzeige({ kategorie: r.kategorie, steuersatz: r.steuersatz ?? 0, ownAccount }, kontenrahmen)
      : DIRECT_BOOKING_TEXT[r.kind as Exclude<(typeof UMHAENGBAR)[number], "kategorie" | "aufladung">];
    texte.set(r.id, [...new Set([...(texte.get(r.id) ?? []), text])]);
  }
  return new Map([...texte].map(([id, t]) => [id, t.join(" und ")]));
}
