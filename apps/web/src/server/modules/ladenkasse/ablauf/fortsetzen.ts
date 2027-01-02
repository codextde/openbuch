import { VERKAUF_BEENDET } from "@haben/core";
import { eq, isNull } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkasseBons, ladenkassen, ladenkasseVorgaenge, ladenkasseZahlversuche } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { LadenkasseError } from "../fehler.ts";
import { klaereVerkauf } from "../karte/klaeren.ts";
import { merkeZahlversuch, vollende, type Vollendung } from "./beleg-schreiben.ts";
import { bucheRechnungsbon } from "./buchen.ts";
import { allePositionen, type Bediener, ladeZahlversuch, offenerVorgang, sperreKasse, type VorgangRow, type ZahlversuchRow } from "./lesen.ts";
import { inReihe } from "./reihe.ts";

/*
 * Was liegen geblieben ist, zu Ende bringen. Steht das Ende eines Vorgangs schon fest, fehlt nur noch sein Beleg, etwa nach
 * einem Absturz: Dann macht die nächste Arbeit an der Kasse ihn fertig. Ein unbezahlter Verkauf gehört dem Kassierer, solange
 * er daran arbeitet, auch über Mitternacht.
 */

const uhrzeit = (zeit: Date) => zeit.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });

export const KASSE_SELBST: Bediener = { id: "system:ladenkasse", name: "Automatisch" };

/** So lange nach der letzten Zeile kann noch jemand vor der Kasse stehen */
const LEBT = 60 * 60_000;
/** Länger geht kein Verkauf über seinen Kassentag hinaus, auch wenn jemand immer wieder etwas dazutippt */
const HOECHSTENS = 24 * 60 * 60_000;

/** Ob an einem unbezahlten Verkauf noch jemand arbeitet */
export async function wirdBedient(kasseId: string, jetzt: Date): Promise<boolean> {
  const offen = await offenerVorgang(kasseId);
  if (!offen || jetzt.getTime() - offen.begonnenAm.getTime() > HOECHSTENS || (await ladeZahlversuch(offen.id))) return false;
  const zeiten = (await allePositionen(offen.id)).flatMap((p) => [p.erfasstAm, p.gestrichenAm ?? p.erfasstAm]);
  return jetzt.getTime() - Math.max(offen.begonnenAm.getTime(), ...zeiten.map((z) => z.getTime())) < LEBT;
}

export interface Beenden extends Pick<Vollendung, "aufgeben"> {
  /** Einen unbezahlten Verkauf abbrechen, statt ihn zu melden */
  abbrechen?: boolean;
}

/** Ein Vorgang, der bezahlt war, bekommt seinen Beleg; ein liegengebliebener endet als Abbruch. Läuft in der Reihe der Kasse */
export async function beendeOffenen(bediener: Bediener, kasseId: string, jetzt: Date, { abbrechen = false, aufgeben = false }: Beenden = {}): Promise<void> {
  const offen = await offenerVorgang(kasseId);
  if (!offen) return;
  const versuch = await ladeZahlversuch(offen.id);
  const karte = versuch ? null : await klaereVerkauf(bediener.id, offen.id, jetzt);
  if (!versuch && karte === null && !abbrechen)
    throw new LadenkasseError("An dieser Kasse läuft noch ein Verkauf. Kassiere ihn oder brich ihn ab, dann kannst du abschließen.");
  if (!versuch)
    await withActor(bediener.id, async (tx) => {
      const { kartenanbieter } = await sperreKasse(tx, kasseId);
      await merkeZahlversuch(
        tx,
        bediener.id,
        offen,
        karte === null ? { ergebnis: "abbruch" } : { ergebnis: "beleg", zahlungen: [{ art: "Unbar", name: kartenanbieter, betrag: karte }], gegeben: null },
        jetzt,
      );
    });
  await vollende(bediener.id, offen.id, jetzt, { aufgeben });
  await bucheRechnungsbon(bediener.id, offen.id, jetzt).catch(() => undefined);
}

/** Wie setzeFort, für Arbeiten, die schon in der Reihe der Kasse laufen */
export async function setzeFortInReihe(bediener: Bediener, kasseId: string, jetzt: Date): Promise<void> {
  const offen = await offenerVorgang(kasseId);
  if (offen && (await ladeZahlversuch(offen.id))) await beendeOffenen(bediener, kasseId, jetzt);
}

/** Nach einem Absturz zwischen Bezahlen und Beleg: macht weiter, ohne den Kunden noch einmal zahlen zu lassen */
export const setzeFort = (bediener: Bediener, kasseId: string, jetzt = new Date()): Promise<void> =>
  inReihe(kasseId, () => setzeFortInReihe(bediener, kasseId, jetzt));

/** Für den Zeitplan: jede Kasse, an der nur noch ein Beleg fehlt */
export async function setzeAlleFort(jetzt: Date): Promise<{ kasse: string; fehler: string }[]> {
  const [v, k] = [ladenkasseVorgaenge, ladenkassen];
  const offene = await db
    .select({ id: k.id, name: k.name })
    .from(v)
    .innerJoin(k, eq(k.id, v.kasseId))
    .innerJoin(ladenkasseZahlversuche, eq(ladenkasseZahlversuche.vorgangId, v.id))
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.vorgangId, v.id))
    .where(isNull(ladenkasseBons.vorgangId));
  const fehler: { kasse: string; fehler: string }[] = [];
  for (const { id, name } of offene)
    await setzeFort(KASSE_SELBST, id, jetzt).catch((error: unknown) => void fehler.push({ kasse: name, fehler: fehlertext(error) }));
  return fehler;
}

/** Warum an diesem Verkauf nichts mehr geht, so, dass der Kassierer weiß, was mit dem Geld des Kunden ist */
export function verkaufBeendet(vorgang: VorgangRow, versuch: ZahlversuchRow): LadenkasseError {
  const text = (() => {
    const beleg = `Beleg ${vorgang.nummer}`;
    if (versuch.ergebnis === "beleg") return `Dieser Verkauf ist schon bezahlt, mit ${beleg}. Was nicht stimmt, stornierst du dort.`;
    if (versuch.createdBy !== KASSE_SELBST.id) return `Dieser Verkauf ist abgebrochen, mit ${beleg}. Kassiert ist damit nichts. Erfasse ihn neu.`;
    const zuLange = versuch.beendetAm.getTime() - vorgang.begonnenAm.getTime() > HOECHSTENS ? "war über einen Tag offen" : "lag über eine Stunde";
    return `Dieser Verkauf war seit ${uhrzeit(vorgang.begonnenAm)} Uhr offen und ${zuLange}. Um ${uhrzeit(versuch.beendetAm)} Uhr hat die Kasse den Tag abgeschlossen und ihn abgebrochen, mit ${beleg}. Kassiert ist damit nichts. Erfasse ihn neu.`;
  })();
  return new LadenkasseError(text, { felder: [VERKAUF_BEENDET] });
}
