import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { datevBelege, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { mitDenselben, vergleiche } from "./ausgang.ts";
import { belegname, type Uebertragung } from "./belege.ts";
import { schonHinaus } from "./frueheres.ts";
import { DatevError, verbindungGesperrt } from "./konto.ts";
import { siehNach } from "./nachschau.ts";
import { fuehrtBuchSeit, nachsehenBis } from "./offene.ts";
import { vergaben, vermerke } from "./stapelbuchungen.ts";
import { ausstehend, imExportprotokoll, monatSchema, type Monatswahl, verbunden } from "./uebertragung.ts";

/*
 * Was nur ein Mensch weiß: auf anderem Weg übergeben, von der Kanzlei verknüpft oder gelöscht und, wo DATEV keine klare Antwort gab, ob
 * der Stapel ankam. Jeder Vermerk trägt Name und Zeit, und kein Monat wird dadurch „Vollständig“.
 */

const u = datevUebertragungen;
const b = datevBelege;
const GEAENDERT = "Der Stand hat sich geändert. Lade die Seite neu.";
const GELOESCHT = "Laut Kanzlei in DATEV gelöscht.";

/** Was „Schon anders übergeben“ vermerkt: gab es einen früheren Stapel, nur dessen Buchungen und ihre Belege, sonst alles Offene */
export async function vermerkbar(wahl: Monatswahl) {
  const { ziel, frei, dateien, inhalt } = await ausstehend(await verbunden(wahl.umgebung), wahl);
  const datei = await schonHinaus({ ...inhalt, buchungen: frei.map((e) => e.id) });
  const drin = datei && new Set(datei.buchungen);
  const spaeter = drin ? frei.filter((e) => !drin.has(e.id)) : [];
  const nurSpaeter = new Set(belegbildQuellen(spaeter).map((q) => q.id));
  for (const { id } of belegbildQuellen(frei.filter((e) => drin?.has(e.id)))) nurSpaeter.delete(id);
  const offen = dateien.filter((d) => !d.fertig);
  return { ziel, am: datei?.am ?? null, buchungen: datei?.buchungen ?? frei.map((e) => e.id), spaeter: spaeter.length, offen, nurSpaeter };
}

export const vermerkSchema = z.discriminatedUnion("was", [
  /** Der ganze Monat; `buchungen` ist die Zahl, die in der Frage stand */
  monatSchema.extend({ was: z.literal("monat"), buchungen: z.number().int().min(0) }),
  monatSchema.extend({ was: z.literal("beleg"), quelle: z.uuid() }),
  /** Ein Beleg, den die Kanzlei in DATEV von Hand mit seiner Buchung verknüpft hat */
  monatSchema.extend({ was: z.literal("verknuepft"), quelle: z.uuid() }),
]);

/** Auf anderem Weg übergeben: Gesendet wird davon nichts mehr */
export async function vermerkeUebergeben(actor: string, vermerk: z.output<typeof vermerkSchema>, now = new Date()): Promise<void> {
  if (vermerk.was === "verknuepft") return vermerkeVerknuepft(actor, vermerk, vermerk.quelle, now);
  const { ziel, buchungen, offen, nurSpaeter } = await vermerkbar(vermerk);
  const ganz = vermerk.was === "monat";
  if (ganz && vermerk.buchungen !== buchungen.length) throw new DatevError(GEAENDERT);
  const dateien = offen.filter(({ beleg }) => (ganz ? !nurSpaeter.has(beleg.id) : beleg.id === vermerk.quelle));
  const { umgebung, mandant } = ziel;
  const bestaetigt = { status: "erledigt" as const, bestaetigtVon: actor, bestaetigtAm: now };
  await withActor(actor, async (tx) => {
    await verbindungGesperrt(umgebung, tx);
    const laufende = await tx
      .select({ id: u.id })
      .from(u)
      .where(and(eq(u.umgebung, umgebung), eq(u.mandant, mandant), isNull(u.fertigAm)));
    if (laufende.length > 0) throw new DatevError("Gerade läuft eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    if (ganz) {
      const vergeben = await vergaben(ziel, tx);
      if (buchungen.some((id) => vergeben.has(id))) throw new DatevError(GEAENDERT);
      await vermerke(tx, ziel, buchungen, actor, now);
    }
    for (const { beleg, kennung, zeile } of dateien) {
      const werte = { umgebung, mandant, art: beleg.art, quelleId: beleg.id, datei: kennung, name: belegname(beleg), ...bestaetigt };
      if (zeile)
        await tx
          .update(b)
          .set({ ...bestaetigt, geaendertAm: now })
          .where(eq(b.id, zeile.id));
      else await tx.insert(b).values({ ...werte, guid: crypto.randomUUID() });
    }
  });
}

async function vermerkeVerknuepft(actor: string, wahl: Monatswahl, quelle: string, now: Date): Promise<void> {
  const { id: umgebung, mandant } = await verbunden(wahl.umgebung);
  const geaendert = await withActor(actor, (tx) =>
    tx
      .update(b)
      .set({ bestaetigtVon: actor, bestaetigtAm: now })
      .where(and(eq(b.umgebung, umgebung), eq(b.mandant, mandant), eq(b.quelleId, quelle), eq(b.status, "gesendet"), isNull(b.bestaetigtVon)))
      .returning({ id: b.id }),
  );
  if (geaendert.length === 0) throw new DatevError(GEAENDERT);
}

export const entscheidungSchema = z.object({
  id: z.uuid(),
  was: z.enum(["angekommen", "nicht_angekommen", "geloescht", "anderer_geloescht", "nachsehen"]),
});
type Entscheidung = z.output<typeof entscheidungSchema>["was"];
/** In welchem Stand sich die Frage stellt */
const gefragtBei = (was: Entscheidung) => (was === "geloescht" || was === "anderer_geloescht" ? "doppelt" : "ungewiss");

/** `nachsehen` fragt DATEV jetzt und liefert die Antwort; senden tut es nie */
async function frageDatev(zeile: Uebertragung): Promise<string> {
  const row = await verbunden(zeile.umgebung);
  if (row.mandant !== zeile.mandant) throw new DatevError("Dafür muss OpenBuch mit demselben Mandanten verbunden sein.");
  return siehNach(zeile);
}

const entscheide = async (tx: Tx, alt: Uebertragung, was: Exclude<Entscheidung, "nachsehen">, werte: Partial<typeof u.$inferInsert>) => {
  const [neu] = await tx
    .update(u)
    .set(werte)
    .where(and(eq(u.id, alt.id), eq(u.status, gefragtBei(was)), isNull(u.entschiedenVon)))
    .returning();
  if (!neu) throw new DatevError(GEAENDERT);
  return neu;
};

/** Die Kanzlei hat den anderen gelöscht: Was nur darin stand, ist wieder offen */
async function behalteDiesen(tx: Tx, alt: Uebertragung, entschieden: Partial<typeof u.$inferInsert>): Promise<void> {
  const andere = (await mitDenselben(tx, alt, ["uebertragen"])).map((z) => z.id);
  if (andere.length === 0) throw new DatevError(GEAENDERT);
  await entscheide(tx, alt, "anderer_geloescht", { status: "uebertragen", meldung: null });
  await tx
    .update(u)
    .set({ ...entschieden, status: "doppelt", meldung: GELOESCHT, auchBestaetigtAm: null })
    .where(inArray(u.id, andere));
}

/**
 * Wo DATEV keine klare Antwort gab, entscheidet ein Mensch. Nur `nicht_angekommen` gibt die Buchungen zum zweiten Senden frei. OpenBuch
 * sieht danach weiter nach: Taucht der Stapel doch auf, zählt das mehr als die Entscheidung.
 */
export async function entscheideUebertragung(
  actor: string,
  { id, was }: z.output<typeof entscheidungSchema>,
  now = new Date(),
): Promise<{ antwort: string | null }> {
  await fuehrtBuchSeit(now);
  const [alt] = await db.select().from(u).where(eq(u.id, id));
  if (!alt || alt.status !== gefragtBei(was)) throw new DatevError(GEAENDERT);
  if (was === "nachsehen") return { antwort: await frageDatev(alt) };
  const entschieden = { entschiedenVon: actor, entschiedenAm: now, ...(alt.nachsehenBis ? { nachsehenBis: nachsehenBis(now), naechsterLauf: now } : {}) };
  await withActor(actor, async (tx) => {
    if (was === "geloescht") return void (await entscheide(tx, alt, was, { ...entschieden, meldung: GELOESCHT }));
    if (was === "anderer_geloescht") return behalteDiesen(tx, alt, entschieden);
    const da = was === "angekommen";
    const werte = da
      ? { status: "bestaetigt" as const, meldung: "Laut Kanzlei sind alle Buchungen da." }
      : { status: "fehler" as const, meldung: "Laut Kanzlei nicht angekommen." };
    const neu = await entscheide(tx, alt, was, { ...entschieden, ...werte });
    if (da) await imExportprotokoll(tx, neu);
    await vergleiche(tx, neu);
  });
  return { antwort: null };
}
