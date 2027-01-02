import { type Cents, formatEuro, inCents } from "@haben/core";
import { and, asc, eq, isNull, lt, max, min, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkasseAbschluesse, ladenkasseBons, ladenkassen, ladenkasseTage, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { today } from "../../../today.ts";
import { LadenkasseError } from "../fehler.ts";
import { bucheAbschluss } from "./buchen.ts";
import { fuehreAusInReihe } from "./einzelvorgang.ts";
import { beendeOffenen, KASSE_SELBST, wirdBedient } from "./fortsetzen.ts";
import { type Bediener, bargeldstand, ladeKasse, offenerTag, sperreKasse, type TagRow } from "./lesen.ts";
import { inReihe } from "./reihe.ts";

/*
 * Tagesabschluss (Z-Bon). Von Hand am Ende des Tages mit gezähltem Bargeld, auch erst nach Mitternacht. Vergisst es jemand,
 * schließt die Kasse den Tag selbst ab: vor dem ersten Vorgang des nächsten Tages oder ein paar Stunden nach dem letzten
 * Beleg. Ein offener Verkauf gehört vorher beendet.
 */

export const abschliessenSchema = z.object({
  kasseId: z.uuid(),
  /** Gezähltes Bargeld; null = nicht gezählt, dann gilt der Bestand laut Kasse */
  gezaehlt: inCents(z.number().int().min(0).max(100_000_000)).nullable().default(null),
  /** Bestand, den der Bildschirm beim Zählen zeigt; hat inzwischen jemand verkauft, zählt er noch einmal */
  bestand: inCents(z.number().int()).optional(),
});

/** So lange nach dem letzten Beleg kann noch jemand zählen, auch nach Mitternacht */
const ZAEHLZEIT = 4 * 60 * 60_000;

/** Der Unterschied zwischen gezähltem und errechnetem Bargeld ist ein eigener Beleg (DSFinV-K, Anhang C: DifferenzSollIst) */
async function belegeDifferenz(bediener: Bediener, tag: TagRow, gezaehlt: number, jetzt: Date): Promise<Cents> {
  const differenz = gezaehlt - (await bargeldstand(tag));
  if (differenz === 0) return 0;
  await fuehreAusInReihe(
    bediener,
    tag.kasseId,
    crypto.randomUUID(),
    { art: "differenz" },
    () =>
      Promise.resolve({
        art: "differenz",
        notiz: `Gezählt ${formatEuro(gezaehlt)}`,
        positionen: [
          {
            text: differenz > 0 ? "Zu viel in der Kasse" : "Zu wenig in der Kasse",
            gvTyp: "DifferenzSollIst",
            menge: 1000,
            einzelpreis: differenz,
            betrag: differenz,
            steuer: "nicht_steuerbar",
          },
        ],
        zahlung: { art: "Bar", name: "Bar", betrag: differenz },
      }),
    jetzt,
  );
  return differenz;
}

async function schreibeAbschluss(actor: string, tag: TagRow, gezaehlt: number | null, jetzt: Date): Promise<void> {
  await withActor(actor, async (tx) => {
    await sperreKasse(tx, tag.kasseId);
    const n = ladenkasseVorgaenge;
    const [nummern] = await tx
      .select({ erster: min(n.nummer), letzter: max(n.nummer) })
      .from(n)
      .where(eq(n.tagId, tag.id));
    const bestand = await bargeldstand(tag, tx);
    await tx
      .insert(ladenkasseAbschluesse)
      .values({ tagId: tag.id, erstelltAm: jetzt, erster: nummern?.erster ?? null, letzter: nummern?.letzter ?? null, bestand, gezaehlt, createdBy: actor });
  });
}

export interface Abschlussergebnis {
  tagId: string;
  zNummer: number;
  /** Warum der Abschluss noch nicht im Kassenbuch steht; null, wenn er es tut oder eine Testkasse ihn nicht braucht */
  buchungsfehler: string | null;
  /** Gezählt minus errechnet; ins Kassenbuch kommt sie erst mit ihrer Ursache (differenz.ts) */
  differenz: Cents;
}

async function schliesseTag(bediener: Bediener, tag: TagRow, gezaehlt: number | null, jetzt: Date): Promise<Abschlussergebnis> {
  const differenz = gezaehlt === null ? 0 : await belegeDifferenz(bediener, tag, gezaehlt, jetzt);
  await schreibeAbschluss(bediener.id, tag, gezaehlt, jetzt);
  // Der Abschluss gilt auch, wenn das Kassenbuch ihn gerade nicht nimmt; er steht dann unter „Noch nicht gebucht“
  const buchungsfehler = await bucheAbschluss(bediener.id, tag.id, jetzt).then(() => null, fehlertext);
  return { tagId: tag.id, zNummer: tag.zNummer, buchungsfehler, differenz };
}

/** Schließt den offenen Kassentag ab. Wer erst nach Mitternacht zählt, schließt damit den von gestern */
export async function schliesseAb(bediener: Bediener, input: z.input<typeof abschliessenSchema>, jetzt = new Date()): Promise<Abschlussergebnis> {
  const { kasseId, gezaehlt, bestand } = abschliessenSchema.parse(input);
  await ladeKasse(kasseId);
  return inReihe(kasseId, async () => {
    const tag = await offenerTag(kasseId);
    const verlassen = tag !== undefined && tag.tag < today(jetzt) && !(await wirdBedient(kasseId, jetzt));
    await beendeOffenen(verlassen ? KASSE_SELBST : bediener, kasseId, jetzt, { abbrechen: verlassen });
    if (!tag) throw new LadenkasseError("Seit dem letzten Abschluss war nichts an dieser Kasse.");
    if (bestand !== undefined && bestand !== (await bargeldstand(tag)))
      throw new LadenkasseError("Inzwischen hat sich das Bargeld geändert. Zähl noch einmal.");
    return schliesseTag(bediener, tag, gezaehlt, jetzt);
  });
}

/**
 * Schließt einen Tag ab, der nicht von heute ist, samt liegengebliebenem Verkauf. Ohne einen passiert nichts, und solange noch
 * jemand einen Verkauf von gestern bedient, auch nicht: Er endet in seinem Kassentag, abgeschlossen wird danach
 */
export async function schliesseVortag(kasseId: string, jetzt = new Date()): Promise<Abschlussergebnis | null> {
  const offen = await offenerTag(kasseId);
  if (!offen || offen.tag >= today(jetzt)) return null;
  return inReihe(kasseId, async () => {
    const tag = await offenerTag(kasseId);
    if (!tag || tag.tag >= today(jetzt) || (await wirdBedient(kasseId, jetzt))) return null;
    await beendeOffenen(KASSE_SELBST, kasseId, jetzt, { abbrechen: true });
    return schliesseTag(KASSE_SELBST, tag, null, jetzt);
  });
}

/** Vor einem Wechsel der TSE: Der Tag endet an der alten, auch wenn sie nichts mehr annimmt */
export const schliesseVorWechsel = (bediener: Bediener, kasseId: string, jetzt: Date): Promise<void> =>
  inReihe(kasseId, async () => {
    await beendeOffenen(bediener, kasseId, jetzt, { abbrechen: true, aufgeben: true });
    const tag = await offenerTag(kasseId);
    if (tag) await schliesseTag(bediener, tag, null, jetzt);
  });

/** Für den Zeitplan: alle Kassen, deren Tag vorbei ist und an denen seit Stunden nichts mehr war */
export async function schliesseVergessene(jetzt = new Date()): Promise<{ kasse: string; fehler: string }[]> {
  const offene = await db
    .select({ id: ladenkassen.id, name: ladenkassen.name })
    .from(ladenkasseTage)
    .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseTage.kasseId))
    .leftJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
    .where(
      and(
        isNull(ladenkasseAbschluesse.tagId),
        lt(ladenkasseTage.tag, today(jetzt)),
        sql`not exists (select 1 from ${ladenkasseVorgaenge} v left join ${ladenkasseBons} b on b.vorgang_id = v.id
          where v.tag_id = ${ladenkasseTage.id} and coalesce(b.beendet_am, v.begonnen_am) > ${new Date(jetzt.getTime() - ZAEHLZEIT).toISOString()}::timestamptz)`,
      ),
    )
    .orderBy(asc(ladenkassen.name));
  const fehler: { kasse: string; fehler: string }[] = [];
  for (const { id, name } of offene) {
    try {
      await schliesseVortag(id, jetzt);
    } catch (error) {
      fehler.push({ kasse: name, fehler: fehlertext(error) });
    }
  }
  return fehler;
}
