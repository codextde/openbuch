import { type Cents, KASSEN_BEWEGUNGEN, KASSENBUCH_STEUER, type VerkaufsSteuer } from "@haben/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withActor } from "../../../db/actor.ts";
import { db, type Db, type Tx } from "../../../db/index.ts";
import {
  ladenkasseAbschluesse,
  ladenkasseBons,
  ladenkasseBonSteuern,
  ladenkasseBonZahlungen,
  ladenkasseBuchungen,
  ladenkassen,
  ladenkassePositionen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseVorgaenge,
} from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { today } from "../../../today.ts";
import {
  bucheLadenkassentag,
  bucheRechnungszahlung,
  kassenzeileGilt,
  type Ladenkassentag,
  storniereRechnungszahlung,
  tageseinnahmeGebucht,
} from "../../bank/index.ts";
import { ladeBon, ladeKasse, ladeVorgang } from "./lesen.ts";

/*
 * Was die Kasse in die Bücher schreibt. Gebucht wird nach dem Signieren und einzeln wiederholbar: Ein gesperrter Zeitraum
 * oder ein negatives Kassenbuch hält weder einen Verkauf noch einen Abschluss auf. Eine Testkasse bucht nie.
 */

const v = ladenkasseVorgaenge;
const erster = alias(ladenkasseVorgaenge, "erster");

/** Summen eines Kassentags, wie das Kassenbuch sie braucht */
export async function tagessummen(tagId: string, q: Db | Tx = db): Promise<Pick<Ladenkassentag, "umsaetze" | "karten" | "bewegungen">> {
  // Ein Storno zählt zu dem, was er storniert: zum Umsatz oder zur Zahlung einer Rechnung
  const art = sql<string>`coalesce(${erster.art}, ${v.art})`;
  const steuern = await q
    .select({ steuer: ladenkasseBonSteuern.steuer, betrag: sql<string>`sum(${ladenkasseBonSteuern.brutto})` })
    .from(ladenkasseBonSteuern)
    .innerJoin(v, eq(v.id, ladenkasseBonSteuern.vorgangId))
    .leftJoin(erster, eq(erster.id, v.storniertId))
    .where(and(eq(v.tagId, tagId), eq(art, "verkauf")))
    .groupBy(ladenkasseBonSteuern.steuer)
    .orderBy(asc(ladenkasseBonSteuern.steuer));
  const karten = await q
    .select({ anbieter: ladenkasseBonZahlungen.name, betrag: sql<string>`sum(${ladenkasseBonZahlungen.betrag})` })
    .from(ladenkasseBonZahlungen)
    .innerJoin(v, eq(v.id, ladenkasseBonZahlungen.vorgangId))
    .where(and(eq(v.tagId, tagId), eq(ladenkasseBonZahlungen.art, "Unbar")))
    .groupBy(ladenkasseBonZahlungen.name)
    .orderBy(asc(ladenkasseBonZahlungen.name));
  const bewegungen = await q
    .select({ name: ladenkassePositionen.gvName, betrag: sql<string>`sum(${ladenkassePositionen.betrag})` })
    .from(ladenkassePositionen)
    .innerJoin(v, eq(v.id, ladenkassePositionen.vorgangId))
    .leftJoin(erster, eq(erster.id, v.storniertId))
    .where(and(eq(v.tagId, tagId), eq(art, "bewegung")))
    .groupBy(ladenkassePositionen.gvName);
  return {
    umsaetze: steuern.map((s) => ({ steuer: KASSENBUCH_STEUER[s.steuer as VerkaufsSteuer], betrag: Number(s.betrag) as Cents })),
    karten: karten.map((k) => ({ anbieter: k.anbieter, betrag: Number(k.betrag) as Cents })),
    bewegungen: Object.values(KASSEN_BEWEGUNGEN).flatMap(({ label, buch }) => {
      const summe = bewegungen.find((b) => b.name === label);
      return buch && summe ? [{ art: buch, betrag: Number(summe.betrag) as Cents }] : [];
    }),
  };
}

async function gebuchterTag(tx: Tx, tagId: string): Promise<boolean> {
  const rows = await tx.select({ id: ladenkasseBuchungen.tageseinnahmeId }).from(ladenkasseBuchungen).where(eq(ladenkasseBuchungen.tagId, tagId));
  for (const { id } of rows) if (id && (await tageseinnahmeGebucht(tx, id))) return true;
  return false;
}

/** Bucht einen Abschluss ins Kassenbuch; ist er schon gebucht oder gehört er einer Testkasse, passiert nichts */
export async function bucheAbschluss(actor: string, tagId: string, jetzt = new Date()): Promise<void> {
  await withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ tag: ladenkasseTage, gezaehlt: ladenkasseAbschluesse.gezaehlt, umgebung: ladenkasseTse.umgebung, kasseId: ladenkassen.id })
      .from(ladenkasseTage)
      .innerJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
      .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseTage.kasseId))
      .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
      .where(eq(ladenkasseTage.id, tagId))
      .for("update", { of: ladenkassen });
    if (!row || row.umgebung !== "echt" || (await gebuchterTag(tx, tagId))) return;
    const { tag, gezaehlt, kasseId } = row;
    const summen = await tagessummen(tagId, tx);
    const { id } = await bucheLadenkassentag(
      tx,
      actor,
      { datum: tag.tag, zNummer: tag.zNummer, kasse: tag.stammdaten.kasse.name, kassenId: kasseId, gezaehlt, ...summen },
      today(jetzt),
    );
    await tx.insert(ladenkasseBuchungen).values({ tagId, tageseinnahmeId: id, createdBy: actor });
  });
}

/** Bucht die Zahlung einer Rechnung oder nimmt sie nach einem Storno zurück; noch einmal aufgerufen passiert nichts */
export async function bucheRechnungsbon(actor: string, vorgangId: string, jetzt = new Date()): Promise<void> {
  const vorgang = await ladeVorgang(vorgangId);
  const bon = await ladeBon(vorgangId);
  if (!vorgang?.rechnungId || bon?.ergebnis !== "beleg") return;
  const { tse } = await ladeKasse(vorgang.kasseId);
  if (tse.umgebung !== "echt") return;
  const datum = today(bon.beendetAm);
  await withActor(actor, async (tx) => {
    const b = ladenkasseBuchungen;
    await tx.select({ id: ladenkassen.id }).from(ladenkassen).where(eq(ladenkassen.id, vorgang.kasseId)).for("update");
    const [schon] = await tx.select({ id: b.cashEntryId }).from(b).where(eq(b.vorgangId, vorgangId));
    if (schon) return;
    if (vorgang.art === "rechnung") {
      const [storno] = await tx.select({ id: v.id }).from(v).where(eq(v.storniertId, vorgangId));
      if (storno) return;
      const row = await bucheRechnungszahlung(
        tx,
        { invoiceId: vorgang.rechnungId!, betrag: bon.summe, datum, text: `Ladenkasse Beleg ${vorgang.nummer} · Rechnung ${vorgang.notiz}` },
        today(jetzt),
      );
      await tx.insert(b).values({ vorgangId, cashEntryId: row.id, createdBy: actor });
      return;
    }
    const [zahlung] = await tx.select({ id: b.cashEntryId }).from(b).where(eq(b.vorgangId, vorgang.storniertId!));
    // Hat jemand die Zahlung schon im Kassenbuch storniert, ist nichts mehr zurückzunehmen
    if (!zahlung?.id || !(await kassenzeileGilt(tx, zahlung.id))) return;
    const row = await storniereRechnungszahlung(tx, zahlung.id, datum, `Ladenkasse Beleg ${vorgang.nummer}`);
    await tx.insert(b).values({ vorgangId, cashEntryId: row.id, createdBy: actor });
  });
}

export interface OffeneBuchung {
  art: "abschluss" | "rechnung";
  id: string;
  kasse: string;
  text: string;
}

/** Abschlüsse und bezahlte Rechnungen echter Kassen, die noch nicht im Kassenbuch stehen */
export async function offeneBuchungen(q: Db | Tx = db): Promise<OffeneBuchung[]> {
  const gilt = sql`exists (select 1 from openbuch_ladenkasse_buchungen b join openbuch_tageseinnahmen t on t.id = b.tageseinnahme_id
    where b.tag_id = ${ladenkasseAbschluesse.tagId} and not exists (select 1 from openbuch_tageseinnahmen r where r.reverses_id = t.id))`;
  const tage = await q
    .select({ id: ladenkasseTage.id, kasse: ladenkassen.name, zNummer: ladenkasseTage.zNummer, tag: ladenkasseTage.tag })
    .from(ladenkasseAbschluesse)
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, ladenkasseAbschluesse.tagId))
    .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseTage.kasseId))
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), sql`not ${gilt}`))
    .orderBy(asc(ladenkasseTage.tag));
  // Eine Zahlung ohne Buchung, oder ein Storno, dessen Zahlung im Kassenbuch noch gilt
  const rechnungOffen = sql`((${v.art} = 'rechnung' and not exists (select 1 from openbuch_ladenkasse_vorgaenge s where s.storniert_id = ${v.id}))
    or (${v.art} = 'storno' and exists (select 1 from openbuch_ladenkasse_buchungen b where b.vorgang_id = ${v.storniertId}
      and not exists (select 1 from cash_entries r where r.reverses_id = b.cash_entry_id))))`;
  const rechnungen = await q
    .select({ id: v.id, kasse: ladenkassen.name, nummer: v.nummer, notiz: v.notiz })
    .from(v)
    .innerJoin(ladenkasseBons, and(eq(ladenkasseBons.vorgangId, v.id), eq(ladenkasseBons.ergebnis, "beleg")))
    .innerJoin(ladenkassen, eq(ladenkassen.id, v.kasseId))
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, v.tseId))
    .leftJoin(ladenkasseBuchungen, eq(ladenkasseBuchungen.vorgangId, v.id))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), isNull(ladenkasseBuchungen.id), rechnungOffen))
    .orderBy(asc(v.nummer));
  return [
    ...tage.map((t) => ({ art: "abschluss" as const, id: t.id, kasse: t.kasse, text: `Abschluss ${t.zNummer} vom ${t.tag.split("-").reverse().join(".")}` })),
    ...rechnungen.map((r) => ({ art: "rechnung" as const, id: r.id, kasse: r.kasse, text: `Beleg ${r.nummer}, Rechnung ${r.notiz}` })),
  ];
}

/** Bucht, was noch fehlt, und sagt zu jedem, das nicht geht, warum */
export async function bucheOffene(actor: string, jetzt = new Date()): Promise<{ text: string; fehler: string }[]> {
  const fehler: { text: string; fehler: string }[] = [];
  for (const offen of await offeneBuchungen()) {
    try {
      await (offen.art === "abschluss" ? bucheAbschluss(actor, offen.id, jetzt) : bucheRechnungsbon(actor, offen.id, jetzt));
    } catch (error) {
      fehler.push({ text: `${offen.kasse}: ${offen.text}`, fehler: fehlertext(error) });
    }
  }
  return fehler;
}
