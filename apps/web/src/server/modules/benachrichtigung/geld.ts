import { addDays, type Cents, datumDeutsch, formatEuro } from "@haben/core";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { bankkontoStand } from "../../../lib/kontenkarten.ts";
import { wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { bankDuplicateConfirmedSql } from "../../db/bank-open.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { gemeldeteKontostaende as k, geseheneUmsaetze as g } from "../../db/openbuch/benachrichtigung.ts";
import { listAccounts, type StockenderAbruf, stockendeAbrufe } from "../bank/index.ts";
import { benachrichtige } from "./melden.ts";
import { personen } from "./personen.ts";
import { type NeuerUmsatz, sammelMeldung, type UmsatzArt, umsatzArten, umsatzMeldung } from "./umsatz-art.ts";
import { type GespeicherteWahl, ladeWahl } from "./wahl.ts";

/*
 * Was auf den Konten geschieht, stündlich nach dem Kontoabruf: neue Umsätze, ein niedriger Stand und ein Abruf, der stockt.
 * Jeden Umsatz sieht der Lauf einmal an; älteres aus einem Kontoauszug ist keine Neuigkeit.
 */

/** So alt darf ein Umsatz höchstens sein, nach Import und nach Buchungstag */
const IMPORT_HOECHSTENS = sql`interval '3 days'`;
const BUCHUNG_TAGE = 10;
/** Ab so vielen derselben Art in einem Lauf kommt eine Zeile statt vieler */
const EINZELN_BIS = 3;

const t = schema.bankTransactions;
const a = schema.bankAccounts;

async function neueUmsaetze(tx: Tx, heute: string): Promise<(NeuerUmsatz & { kontoId: string })[]> {
  const zeilen = await tx
    .select({
      id: t.id,
      betrag: t.amount,
      name: t.counterpartyName,
      zweck: t.purpose,
      typ: sql<string>`coalesce(${t.type}, '')`,
      kontoId: a.id,
      konto: a.name,
      kreditkarte: sql<boolean>`${a.purpose} = 'kreditkarte'`,
      eigen: sql<boolean>`exists (select 1 from bank_accounts e where e.iban = ${t.counterpartyIban})`,
      mitarbeiter: sql<boolean>`exists (select 1 from openbuch_krankenkassen k where k.iban <> '' and k.iban = ${t.counterpartyIban}) or exists (
        select 1 from employees m cross join lower(replace(${t.counterpartyName} || ' ' || ${t.purpose}, ',', '')) as angaben
        where (m.iban <> '' and m.iban = ${t.counterpartyIban})
          or angaben like any (array['%' || lower(m.vorname || ' ' || m.nachname) || '%', '%' || lower(m.nachname || ' ' || m.vorname) || '%']))`,
      offen: sql<boolean>`not exists (select 1 from allocations z where z.transaction_id = ${t.id}) and not exists (
        select 1 from documents b where b.gross = - ${t.amount} and b.document_date between ${t.bookingDate} - 10 and ${t.bookingDate}
          and not exists (select 1 from allocations z where z.document_id = b.id))`,
    })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(
      and(
        sql`${t.createdAt} > now() - ${IMPORT_HOECHSTENS}`,
        sql`${t.bookingDate} >= ${addDays(heute, -BUCHUNG_TAGE)}`,
        sql`${a.purpose} <> 'privat' and ${a.excludedAt} is null`,
        sql`not exists (select 1 from openbuch_benachrichtigung_umsaetze s where s.id = ${t.id})`,
        sql`not ${bankDuplicateConfirmedSql}`,
      ),
    )
    .orderBy(t.bookingDate, t.id);
  return zeilen;
}

/** Mit Anker: Auf dem Handy steht der Umsatz mit „Foto aufnehmen“ unter der Liste */
const umsatzPfad = ({ id, kontoId }: { id: string; kontoId: string }) => `/bank?konto=${kontoId}&filter=alle&umsatz=${id}#umsatz-panel`;

async function meldeUmsaetze(tx: Tx, userId: string, wahl: GespeicherteWahl, umsaetze: readonly (NeuerUmsatz & { kontoId: string })[]) {
  const jeArt = new Map<UmsatzArt, (NeuerUmsatz & { kontoId: string })[]>();
  for (const umsatz of umsaetze) {
    const art = umsatzArten(umsatz, wahl).find((moeglich) => Object.values(wegeVon(wahl.wege, moeglich)).some(Boolean)) as UmsatzArt | undefined;
    if (art) jeArt.set(art, [...(jeArt.get(art) ?? []), umsatz]);
  }
  for (const [art, liste] of jeArt) {
    if (liste.length > EINZELN_BIS) {
      const pfad = art === "karte" ? "/bank?konto=alle&filter=offen&bewegung=abgang" : "/bank?konto=alle&filter=alle";
      await benachrichtige(tx, [userId], { art, schluessel: `umsaetze:${art}:${liste[0]!.id}`, ...sammelMeldung(art, liste), pfad });
      continue;
    }
    for (const umsatz of liste)
      await benachrichtige(tx, [userId], { art, schluessel: `umsatz:${umsatz.id}`, ...umsatzMeldung(art, umsatz), pfad: umsatzPfad(umsatz) });
  }
}

interface Stand {
  id: string;
  name: string;
  stand: Cents;
  tag: string | null;
}

/** Nur Geschäftskonten: Auf Steuer- und Rücklagekonten ist ein kleiner Stand oft gewollt */
async function geschaeftskonten(): Promise<Stand[]> {
  return (await listAccounts()).flatMap((konto) => {
    const stand = bankkontoStand(konto);
    return konto.purpose === "geschaeft" && !konto.closedOn && stand !== null
      ? [{ id: konto.id, name: konto.name, stand: stand, tag: konto.lastImport?.periodTo ?? null }]
      : [];
  });
}

/** Gemeldet wird das Unterschreiten, nicht jeder Tag darunter; wieder darüber beginnt es von vorn */
async function meldeStand(tx: Tx, userId: string, grenze: Cents | null, konten: readonly Stand[]) {
  const darunter = grenze === null ? [] : konten.filter(({ stand }) => stand < grenze);
  const bekannt = await tx.select({ id: k.id, konto: k.bankAccountId }).from(k).where(eq(k.userId, userId));
  const erledigt = bekannt.filter(({ konto }) => !darunter.some(({ id }) => id === konto)).map(({ id }) => id);
  if (erledigt.length > 0) await tx.delete(k).where(inArray(k.id, erledigt));
  for (const { id, name, stand, tag } of darunter) {
    if (bekannt.some(({ konto }) => konto === id)) continue;
    const [neu] = await tx.insert(k).values({ userId, bankAccountId: id }).returning({ id: k.id });
    await benachrichtige(tx, [userId], {
      art: "stand",
      schluessel: `stand:${neu!.id}`,
      titel: `${name}: noch ${formatEuro(stand)}`,
      text: `Unter deiner Grenze von ${formatEuro(grenze!)}${tag ? `, Stand vom ${datumDeutsch(tag)}` : ""}.`,
      pfad: `/bank?konto=${id}`,
    });
  }
}

const STOCKT = {
  fehler: "liefert keine Umsätze",
  tan: "wartet auf eine TAN",
  abgelaufen: "will eine neue Freigabe",
  angehalten: "nimmt den Zugang nicht mehr an",
} as const satisfies Record<StockenderAbruf["grund"], string>;

/** Neue Umsätze, niedrige Stände und stockende Abrufe für alle, die es angeht; `heute` ist der deutsche Tag */
export async function meldeGeld(heute: string): Promise<void> {
  const [konten, abrufe] = await Promise.all([geschaeftskonten(), stockendeAbrufe(heute)]);
  await db.transaction(async (tx) => {
    // Zwei Läufe zugleich sähen dieselben Umsätze als neu
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('openbuch:benachrichtigung-geld', 0))`);
    const umsaetze = await neueUmsaetze(tx, heute);
    const alle = await personen(tx);
    const empfaenger = alle.filter(({ sieht }) => sieht("bank"));
    for (const { id } of empfaenger) {
      const wahl = await ladeWahl(id, tx);
      await meldeUmsaetze(tx, id, wahl, umsaetze);
      await meldeStand(tx, id, wahl.standUnter, konten);
    }
    for (const { bank, grund, seit, schluessel } of abrufe) {
      await benachrichtige(
        tx,
        alle.map(({ id }) => id),
        { art: "abruf", schluessel: schluessel.at(-1)!, titel: `${bank} ${STOCKT[grund]}`, text: `Seit ${datumDeutsch(seit)}.`, pfad: "/bank/verbindungen" },
      );
    }
    // Auch ohne Empfänger vermerkt: Wer die Meldung später einschaltet, bekommt nicht alles Frühere auf einmal
    if (umsaetze.length > 0)
      await tx
        .insert(g)
        .values(umsaetze.map(({ id }) => ({ id })))
        .onConflictDoNothing();
    await tx.delete(g).where(lt(g.gesehenAt, sql`now() - interval '30 days'`));
  });
}
