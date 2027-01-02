import { datumDeutsch } from "@haben/core";
import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../../db/index.ts";
import { ladenkasseBuchungen, ladenkasseNachtraege, ladenkassen, ladenkasseTse, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { UserError } from "../../../errors.ts";

/*
 * Mit einer Ladenkasse in Betrieb zeichnet ihre TSE jedes Bargeld von Kunden auf (§ 146a AO). Das Kassenbuch nimmt es dann
 * nicht mehr von Hand, auch nicht mit einem früheren Datum; dasselbe prüft die Datenbank (haben_openbuch_ladenkasse_pflicht).
 * Eine Testkasse ändert nichts.
 */

interface EchteKasse {
  name: string;
  seit: string;
  bis: string | null;
}

function echteKassen(q: Db | Tx): Promise<EchteKasse[]> {
  const k = ladenkassen;
  return q
    .select({ name: k.name, seit: sql<string>`${k.inBetriebAm}`, bis: k.ausserBetriebAm })
    .from(k)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, k.tseId))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), isNotNull(k.inBetriebAm)))
    .orderBy(asc(k.inBetriebAm), asc(k.createdAt));
}

const amTag =
  (datum: string) =>
  ({ seit, bis }: EchteKasse): boolean =>
    seit <= datum && (bis === null || datum <= bis);

/** Name einer echten Ladenkasse, die an diesem Tag in Betrieb ist; null ohne eine */
const ladenkasseInBetrieb = async (datum: string, q: Db | Tx): Promise<string | null> => (await echteKassen(q)).find(amTag(datum))?.name ?? null;

/** Die erste echte Ladenkasse, die nicht außer Betrieb ist, und seit wann; null ohne eine */
export const laufendeLadenkasse = async (q: Db | Tx = db): Promise<{ name: string; seit: string } | null> =>
  (await echteKassen(q)).find(({ bis }) => bis === null) ?? null;

export const BAR_UEBER_LADENKASSE = (name: string) =>
  `Bargeld von Kunden kassierst du über die Ladenkasse „${name}“, damit die TSE es aufzeichnet. Eine Rechnung findest du dort unter „Rechnung kassieren“. Die Summe einer anderen Kasse trägst du als Tageseinnahme ein.`;

export const ERSTATTUNG_UEBER_LADENKASSE = (name: string) =>
  `Bargeld an Kunden zahlst du über die Ladenkasse „${name}“ zurück, damit die TSE es aufzeichnet. Die Stornorechnung oder Korrektur findest du dort unter „Rechnung kassieren“.`;

/**
 * Ob Bargeld von Kunden mit diesem Datum ins Kassenbuch darf. Aus der Zeit vor der Ladenkasse nur mit einem Grund; er kommt
 * zurück und gehört mit `merkeNachtrag` an die Zeile. Ohne laufende Ladenkasse ist nichts zu tun: null
 */
export async function pruefeLadenkasse(tx: Tx, datum: string, grund = "", nurDort = BAR_UEBER_LADENKASSE): Promise<string | null> {
  const kassen = await echteKassen(tx);
  const betrieb = kassen.find(amTag(datum));
  if (betrieb) throw new UserError(nurDort(betrieb.name));
  const laeuft = kassen.find(({ bis }) => bis === null);
  if (!laeuft) return null;
  if (grund.trim().length >= 3) return grund.trim();
  throw new UserError(
    `Seit dem ${datumDeutsch(laeuft.seit)} läuft deine Ladenkasse „${laeuft.name}“. Zu Bargeld von davor schreib dazu, warum du es erst jetzt einträgst. Das steht dann auch unter „Für das Finanzamt“.`,
    { felder: ["nachtrag"] },
  );
}

export const merkeNachtrag = async (tx: Tx, actor: string, cashEntryId: string, grund: string | null): Promise<void> => {
  if (grund !== null) await tx.insert(ladenkasseNachtraege).values({ cashEntryId, grund, createdBy: actor });
};

/** Die Tage einer Ladenkasse kommen nur aus ihrem Abschluss, nie von Hand oder aus einer Datei */
export async function pruefeKeineLadenkasse(tx: Tx, name: string): Promise<void> {
  const [row] = await tx.select({ name: ladenkassen.name }).from(ladenkassen).where(sql`lower(${ladenkassen.name}) = lower(${name})`);
  if (row) throw new UserError(`„${row.name}“ ist deine Ladenkasse in OpenBuch. Ihre Tage bucht sie mit dem Abschluss selbst.`);
}

/**
 * Neben der Ladenkasse gibt es nur den Abschluss einer anderen Kasse, und der hat einen Namen und eine Nummer. Ein Tag aus der
 * Zeit davor braucht einen Grund, auch mit Z-Bon
 */
export async function pruefeTageseinnahme(tx: Tx, tag: { datum: string; kasse: string; zNummer: number | null }, grund: string): Promise<string | null> {
  await pruefeKeineLadenkasse(tx, tag.kasse);
  const name = await ladenkasseInBetrieb(tag.datum, tx);
  if (name && tag.kasse && tag.zNummer !== null) return null;
  if (name)
    throw new UserError(
      `Neben deiner Ladenkasse „${name}“ nimmt OpenBuch nur den Abschluss einer anderen Kasse: mit ihrem Namen und der Nummer des Z-Bons. Einzelne Verkäufe gehen über die Ladenkasse.`,
      { felder: ["kasse", "zNummer"] },
    );
  return pruefeLadenkasse(tx, tag.datum, grund);
}

/** Eine Zahlung, die eine andere Kasse schon aufzeichnet, aber noch nicht gebucht hat, kassiert niemand ein zweites Mal */
export async function pruefeRechnungFrei(tx: Tx, invoiceId: string, nummer: string): Promise<void> {
  const v = ladenkasseVorgaenge;
  const [row] = await tx
    .select({ beleg: v.nummer, kasse: ladenkassen.name })
    .from(v)
    .innerJoin(ladenkassen, eq(ladenkassen.id, v.kasseId))
    .innerJoin(ladenkasseTse, and(eq(ladenkasseTse.id, v.tseId), eq(ladenkasseTse.umgebung, "echt")))
    .leftJoin(ladenkasseBuchungen, eq(ladenkasseBuchungen.vorgangId, v.id))
    .where(
      and(
        eq(v.rechnungId, invoiceId),
        eq(v.art, "rechnung"),
        isNull(ladenkasseBuchungen.id),
        sql`not exists (select 1 from openbuch_ladenkasse_vorgaenge s where s.storniert_id = ${v.id})`,
      ),
    );
  if (row)
    throw new UserError(
      `Rechnung ${nummer} kassiert schon die Kasse „${row.kasse}“ mit Beleg ${row.beleg}, er steht noch nicht im Kassenbuch. Stimmt er nicht, storniere ihn dort.`,
    );
}

/** Die bar bezahlte Rechnung steht signiert an der Ladenkasse: Zurück geht sie nur dort, mit einem Storno-Beleg. Eine gebuchte Kassendifferenz darf weg */
export async function assertKeineLadenkasse(tx: Tx, cashEntryId: string): Promise<void> {
  const [row] = await tx
    .select({ nummer: ladenkasseVorgaenge.nummer, kasse: ladenkassen.name })
    .from(ladenkasseBuchungen)
    .innerJoin(ladenkasseVorgaenge, eq(ladenkasseVorgaenge.id, ladenkasseBuchungen.vorgangId))
    .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseVorgaenge.kasseId))
    .where(and(eq(ladenkasseBuchungen.cashEntryId, cashEntryId), ne(ladenkasseVorgaenge.art, "differenz")));
  if (row)
    throw new UserError(
      `Diese Zahlung hat die Ladenkasse „${row.kasse}“ aufgezeichnet. Storniere dort den Beleg ${row.nummer}, dann geht sie auch hier zurück.`,
    );
}
