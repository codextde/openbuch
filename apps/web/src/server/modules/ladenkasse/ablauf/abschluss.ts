import { formatEuro, inCents } from "@haben/core";
import { and, asc, eq, isNull, lt, max, min } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkasseAbschluesse, ladenkassen, ladenkasseTage, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { today } from "../../../today.ts";
import { LadenkasseError } from "../fehler.ts";
import { klaereVerkauf } from "../karte/klaeren.ts";
import { merkeZahlversuch, vollende } from "./beleg-schreiben.ts";
import { bucheAbschluss, bucheRechnungsbon } from "./buchen.ts";
import { fuehreAusInReihe } from "./einzelvorgang.ts";
import { type Bediener, bargeldstand, ladeKasse, ladeZahlversuch, offenerTag, offenerVorgang, sperreKasse, type TagRow } from "./lesen.ts";
import { inReihe } from "./reihe.ts";

/*
 * Tagesabschluss (Z-Bon). Von Hand am Ende des Tages mit gezähltem Bargeld; vergisst es jemand, schließt die Kasse den Tag
 * nach Mitternacht oder vor dem ersten Verkauf des nächsten Tages selbst ab. Ein offener Verkauf gehört vorher beendet.
 */

export const KASSE_SELBST: Bediener = { id: "system:ladenkasse", name: "Automatisch" };

export const abschliessenSchema = z.object({
  kasseId: z.uuid(),
  /** Gezähltes Bargeld; null = nicht gezählt, dann gilt der Bestand laut Kasse */
  gezaehlt: inCents(z.number().int().min(0).max(100_000_000)).nullable().default(null),
  /** Bestand, den der Bildschirm beim Zählen zeigt; hat inzwischen jemand verkauft, zählt er noch einmal */
  bestand: inCents(z.number().int()).optional(),
});

/** Ein Vorgang, der bezahlt war, bekommt seinen Beleg; ein liegengebliebener endet als Abbruch */
async function beendeOffenen(bediener: Bediener, kasseId: string, jetzt: Date, abbrechen: boolean): Promise<void> {
  const offen = await offenerVorgang(kasseId);
  if (!offen) return;
  const versuch = await ladeZahlversuch(offen.id);
  const karte = versuch ? null : await klaereVerkauf(bediener.id, offen.id, jetzt);
  if (karte !== null) {
    await withActor(bediener.id, async (tx) => {
      const { kartenanbieter } = await sperreKasse(tx, kasseId);
      await merkeZahlversuch(
        tx,
        bediener.id,
        offen,
        { ergebnis: "beleg", zahlungen: [{ art: "Unbar", name: kartenanbieter, betrag: karte }], gegeben: null },
        jetzt,
      );
    });
  } else if (!versuch) {
    if (!abbrechen) throw new LadenkasseError("An dieser Kasse läuft noch ein Verkauf. Kassiere ihn oder brich ihn ab, dann kannst du abschließen.");
    await withActor(bediener.id, async (tx) => {
      await sperreKasse(tx, kasseId);
      await merkeZahlversuch(tx, bediener.id, offen, { ergebnis: "abbruch" }, jetzt);
    });
  }
  await vollende(bediener.id, offen.id);
  await bucheRechnungsbon(bediener.id, offen.id, jetzt).catch(() => undefined);
}

/** Nach einem Absturz zwischen Bezahlen und Beleg: macht weiter, ohne den Kunden noch einmal zahlen zu lassen */
export const setzeFort = (bediener: Bediener, kasseId: string, jetzt = new Date()): Promise<void> =>
  inReihe(kasseId, async () => {
    const offen = await offenerVorgang(kasseId);
    if (offen && (await ladeZahlversuch(offen.id))) await beendeOffenen(bediener, kasseId, jetzt, false);
  });

/** Der Unterschied zwischen gezähltem und errechnetem Bargeld ist ein eigener Beleg (DSFinV-K, Anhang C: DifferenzSollIst) */
async function belegeDifferenz(bediener: Bediener, tag: TagRow, gezaehlt: number, jetzt: Date): Promise<void> {
  const differenz = gezaehlt - (await bargeldstand(tag));
  if (differenz === 0) return;
  await fuehreAusInReihe(
    bediener,
    tag.kasseId,
    crypto.randomUUID(),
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
}

async function schliesseTag(bediener: Bediener, tag: TagRow, gezaehlt: number | null, jetzt: Date): Promise<Abschlussergebnis> {
  if (gezaehlt !== null) await belegeDifferenz(bediener, tag, gezaehlt, jetzt);
  await schreibeAbschluss(bediener.id, tag, gezaehlt, jetzt);
  // Der Abschluss gilt auch, wenn das Kassenbuch ihn gerade nicht nimmt; er steht dann unter „Noch nicht gebucht“
  const buchungsfehler = await bucheAbschluss(bediener.id, tag.id, jetzt).then(() => null, fehlertext);
  return { tagId: tag.id, zNummer: tag.zNummer, buchungsfehler };
}

/** Schließt den laufenden Kassentag ab */
export async function schliesseAb(bediener: Bediener, input: z.input<typeof abschliessenSchema>, jetzt = new Date()): Promise<Abschlussergebnis> {
  const { kasseId, gezaehlt, bestand } = abschliessenSchema.parse(input);
  await ladeKasse(kasseId);
  await schliesseVortag(kasseId, jetzt);
  return inReihe(kasseId, async () => {
    await beendeOffenen(bediener, kasseId, jetzt, false);
    const tag = await offenerTag(kasseId);
    if (!tag) throw new LadenkasseError("Seit dem letzten Abschluss war nichts an dieser Kasse.");
    if (bestand !== undefined && bestand !== (await bargeldstand(tag)))
      throw new LadenkasseError("Inzwischen hat sich das Bargeld geändert. Zähl noch einmal.");
    return schliesseTag(bediener, tag, gezaehlt, jetzt);
  });
}

/** Schließt einen Tag ab, der nicht von heute ist, samt liegengebliebenem Verkauf. Ohne einen passiert nichts */
export async function schliesseVortag(kasseId: string, jetzt = new Date()): Promise<Abschlussergebnis | null> {
  const offen = await offenerTag(kasseId);
  if (!offen || offen.tag >= today(jetzt)) return null;
  return inReihe(kasseId, async () => {
    const tag = await offenerTag(kasseId);
    if (!tag || tag.tag >= today(jetzt)) return null;
    await beendeOffenen(KASSE_SELBST, kasseId, jetzt, true);
    return schliesseTag(KASSE_SELBST, tag, null, jetzt);
  });
}

/** Für den Zeitplan: alle Kassen, deren Tag vorbei ist */
export async function schliesseVergessene(jetzt = new Date()): Promise<{ kasse: string; fehler: string }[]> {
  const offene = await db
    .select({ id: ladenkassen.id, name: ladenkassen.name })
    .from(ladenkasseTage)
    .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseTage.kasseId))
    .leftJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
    .where(and(isNull(ladenkasseAbschluesse.tagId), lt(ladenkasseTage.tag, today(jetzt))))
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
