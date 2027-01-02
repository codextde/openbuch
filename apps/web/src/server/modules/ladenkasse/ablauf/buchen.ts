import { type Cents, datumDeutsch, KASSEN_BEWEGUNGEN, KASSENBUCH_STEUER, type VerkaufsSteuer } from "@haben/core";
import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withActor } from "../../../db/actor.ts";
import { db, type Db, type Tx } from "../../../db/index.ts";
import {
  ladenkasseAbschluesse,
  ladenkasseBonSteuern,
  ladenkasseBonZahlungen,
  ladenkasseBuchungen,
  ladenkassen,
  ladenkassePositionen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseVorgaenge,
} from "../../../db/openbuch/ladenkasse.ts";
import { ladenkasseOffen } from "../../../db/openbuch/ladenkasse-offen.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { today } from "../../../today.ts";
import { cashBalance, ladenbuch } from "../../bank/index.ts";
import { ladeBon, ladeKasse, ladeVorgang } from "./lesen.ts";

/*
 * Was die Kasse in die Bücher schreibt. Gebucht wird nach dem Signieren und einzeln wiederholbar: Ein gesperrter Zeitraum
 * oder ein negatives Kassenbuch hält weder einen Verkauf noch einen Abschluss auf. Eine Testkasse bucht nie.
 */

const v = ladenkasseVorgaenge;
const erster = alias(ladenkasseVorgaenge, "erster");

/** Summen eines Kassentags, wie das Kassenbuch sie braucht */
export async function tagessummen(tagId: string, q: Db | Tx = db): Promise<Pick<ladenbuch.Ladenkassentag, "umsaetze" | "karten" | "bewegungen">> {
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
    umsaetze: steuern.map((s) => ({ steuer: KASSENBUCH_STEUER[s.steuer as VerkaufsSteuer], betrag: Number(s.betrag) })),
    karten: karten.map((k) => ({ anbieter: k.anbieter, betrag: Number(k.betrag) })),
    bewegungen: Object.values(KASSEN_BEWEGUNGEN).flatMap(({ label, buch }) => {
      const summe = bewegungen.find((b) => b.name === label);
      return buch && summe ? [{ art: buch, betrag: Number(summe.betrag) }] : [];
    }),
  };
}

/**
 * Bargeld, das laut Kassenbuch außerhalb der echten Ladenkassen liegt: sein Bestand ohne das, was sie beim letzten Abschluss
 * hatten, und mit dem, was seitdem nur zwischen beiden gewandert ist
 */
export async function freiesKassenbuch(tx: Tx, heute: string): Promise<Cents> {
  const ohneBuchung = Object.values(KASSEN_BEWEGUNGEN).flatMap(({ buch, label }) => (buch === null ? [label] : []));
  const [row] = await tx.execute<{ kassen: string; unterwegs: string }>(sql`
    with echte as (select k.id from openbuch_ladenkassen k join openbuch_ladenkasse_tse s on s.id = k.tse_id where s.umgebung = 'echt' and k.ausser_betrieb_am is null),
      letzte as (
        select distinct on (t.kasse_id) a.bestand from openbuch_ladenkasse_abschluesse a join openbuch_ladenkasse_tage t on t.id = a.tag_id
        where t.kasse_id in (select id from echte) order by t.kasse_id, t.z_nummer desc
      )
    select coalesce((select sum(bestand) from letzte), 0) as kassen, coalesce((
      select sum(p.betrag) from openbuch_ladenkasse_positionen p
        join openbuch_ladenkasse_vorgaenge v on v.id = p.vorgang_id
        join openbuch_ladenkasse_tage t on t.id = v.tag_id
      where t.kasse_id in (select id from echte) and p.gv_name in ${ohneBuchung}
        and not exists (select 1 from openbuch_ladenkasse_abschluesse a where a.tag_id = t.id)), 0) as unterwegs`);
  return (await cashBalance(tx, heute)) - Number(row!.kassen) - Number(row!.unterwegs);
}

async function gebuchterTag(tx: Tx, tagId: string): Promise<boolean> {
  const rows = await tx.select({ id: ladenkasseBuchungen.tageseinnahmeId }).from(ladenkasseBuchungen).where(eq(ladenkasseBuchungen.tagId, tagId));
  for (const { id } of rows) if (id && (await ladenbuch.tageseinnahmeGebucht(tx, id))) return true;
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
    if (row?.umgebung !== "echt" || (await gebuchterTag(tx, tagId))) return;
    const { tag, gezaehlt, kasseId } = row;
    const summen = await tagessummen(tagId, tx);
    const { id } = await ladenbuch.bucheLadenkassentag(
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
      const buche = bon.summe < 0 ? ladenbuch.bucheRechnungserstattung : ladenbuch.bucheRechnungszahlung;
      const text = `Ladenkasse Beleg ${vorgang.nummer} · Rechnung ${vorgang.notiz}`;
      const row = await buche(tx, { invoiceId: vorgang.rechnungId!, betrag: Math.abs(bon.summe), datum, text }, today(jetzt));
      await tx.insert(b).values({ vorgangId, cashEntryId: row.id, createdBy: actor });
      return;
    }
    const [zahlung] = await tx.select({ id: b.cashEntryId }).from(b).where(eq(b.vorgangId, vorgang.storniertId!));
    // Hat jemand die Zahlung schon im Kassenbuch storniert, ist nichts mehr zurückzunehmen
    if (!zahlung?.id || !(await ladenbuch.kassenzeileGilt(tx, zahlung.id))) return;
    const row = await ladenbuch.storniereRechnungszahlung(tx, zahlung.id, datum, `Ladenkasse Beleg ${vorgang.nummer}`);
    await tx.insert(b).values({ vorgangId, cashEntryId: row.id, createdBy: actor });
  });
}

export interface OffeneBuchung {
  art: "abschluss" | "rechnung";
  id: string;
  kasse: string;
  text: string;
}

/** Abschlüsse und bezahlte Rechnungen echter Kassen, die noch nicht im Kassenbuch stehen; Differenzen stehen in differenz.ts */
export const offeneBuchungen = async (q: Db | Tx = db): Promise<OffeneBuchung[]> =>
  (await ladenkasseOffen(q)).flatMap(({ art, id, kasse, nummer, tag, notiz }): OffeneBuchung[] => {
    if (art === "abschluss") return [{ art, id, kasse, text: `Abschluss ${nummer} vom ${datumDeutsch(tag)}` }];
    return art === "rechnung" ? [{ art, id, kasse, text: `Beleg ${nummer}, Rechnung ${notiz}` }] : [];
  });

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
