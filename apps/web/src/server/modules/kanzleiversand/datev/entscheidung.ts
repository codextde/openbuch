import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { datevBelege, datevStapelbuchungen, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import { isUniqueViolation } from "../../../errors.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { belegname } from "./belege.ts";
import { DatevError, verbindungGesperrt } from "./konto.ts";
import { erkenneWiederherstellung } from "./offene.ts";
import { beanspruche, gibFrei } from "./stapelbuchungen.ts";
import { ausstehend, buchungenIm, imExportprotokoll, inDateien, monatSchema, type Monatswahl, verbunden } from "./uebertragung.ts";

/* Was nur ein Mensch weiß: auf anderem Weg übergeben, von der Kanzlei verknüpft und, wo DATEV keine klare Antwort gab, ob der Stapel ankam */

const u = datevUebertragungen;
const GEAENDERT = "Der Stand hat sich geändert. Lade die Seite neu.";

/**
 * Was „Schon anders übergeben“ vermerkt. Gibt es einen früheren Stapel, nur dessen Buchungen und ihre Belege: Was danach gebucht wurde,
 * hat die Kanzlei noch nicht und bleibt zum Senden offen.
 */
export async function vermerkbar(wahl: Monatswahl) {
  const { ziel, frei, dateien } = await ausstehend(await verbunden(wahl.umgebung), wahl);
  const datei = await inDateien(frei, wahl);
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
export async function vermerkeUebergeben(actor: string, vermerk: z.output<typeof vermerkSchema>): Promise<void> {
  if (vermerk.was === "verknuepft") return vermerkeVerknuepft(actor, vermerk, vermerk.quelle);
  const { ziel, buchungen, offen, nurSpaeter } = await vermerkbar(vermerk);
  const ganz = vermerk.was === "monat";
  if (ganz && vermerk.buchungen !== buchungen.length) throw new DatevError(GEAENDERT);
  const dateien = offen.filter(({ beleg }) => (ganz ? !nurSpaeter.has(beleg.id) : beleg.id === vermerk.quelle));
  const { umgebung, mandant } = ziel;
  await withActor(actor, async (tx) => {
    await verbindungGesperrt(umgebung, tx);
    const laufende = await tx
      .select({ id: u.id })
      .from(u)
      .where(and(eq(u.umgebung, umgebung), eq(u.mandant, mandant), isNull(u.fertigAm)));
    if (laufende.length > 0) throw new DatevError("Gerade läuft eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    if (ganz) await beanspruche(tx, ziel, buchungen, null);
    for (const { beleg, kennung, zeile } of dateien) {
      const werte = { umgebung, mandant, art: beleg.art, quelleId: beleg.id, datei: kennung, name: belegname(beleg), status: "erledigt" as const };
      if (zeile) await tx.update(datevBelege).set({ status: "erledigt", geaendertAm: new Date() }).where(eq(datevBelege.id, zeile.id));
      else await tx.insert(datevBelege).values({ ...werte, guid: crypto.randomUUID() });
    }
  });
}

async function vermerkeVerknuepft(actor: string, wahl: Monatswahl, quelle: string): Promise<void> {
  const { id: umgebung, mandant } = await verbunden(wahl.umgebung);
  const ihre = (await buchungenIm(wahl.jahr, wahl.zeitraum)).filter((e) => belegbildQuellen([e]).some((q) => q.id === quelle)).map((e) => e.id);
  const s = datevStapelbuchungen;
  const geaendert = await withActor(actor, (tx) =>
    tx
      .update(s)
      .set({ mitVerweis: true })
      .where(and(eq(s.umgebung, umgebung), eq(s.mandant, mandant), inArray(s.buchungId, ihre), eq(s.mitVerweis, false)))
      .returning({ id: s.id }),
  );
  if (geaendert.length === 0) throw new DatevError(GEAENDERT);
}

export const entscheidungSchema = z.object({ id: z.uuid(), was: z.enum(["angekommen", "nicht_angekommen", "nachsehen"]) });

/**
 * Wo DATEV keine klare Antwort gab, entscheidet ein Mensch. Nur `nicht_angekommen` gibt die Buchungen zum zweiten Senden frei;
 * `nachsehen` fragt DATEV und sendet nie.
 */
export async function entscheideUebertragung(actor: string, { id, was }: z.output<typeof entscheidungSchema>, now = new Date()): Promise<void> {
  await erkenneWiederherstellung(now);
  const geaendert = await withActor(actor, async (tx) => {
    const aus = was === "angekommen" ? (["ungewiss", "teilweise"] as const) : (["ungewiss"] as const);
    const [alt] = await tx
      .select()
      .from(u)
      .where(and(eq(u.id, id), inArray(u.status, [...aus])))
      .for("update");
    if (!alt) return false;
    const setze = (werte: Partial<typeof datevUebertragungen.$inferInsert>) =>
      tx
        .update(u)
        .set({ code: null, hilfe: null, ...werte })
        .where(eq(u.id, id));
    if (was === "nachsehen") {
      const row = await verbindungGesperrt(alt.umgebung, tx);
      if (row?.mandant !== alt.mandant || row.entzogenAm) throw new DatevError("Dafür muss OpenBuch mit demselben Mandanten verbunden sein.");
      await setze({ status: alt.auftrag ? "pruefung" : "suche", meldung: null, fertigAm: null, naechsterLauf: now, arbeitetBis: null, versuche: 0 });
    } else if (was === "angekommen") {
      await setze({ status: "uebertragen", meldung: "Von Hand als angekommen vermerkt." });
      if (alt.status === "ungewiss") await imExportprotokoll(tx, alt, `m${Number(alt.monat.slice(5))}`);
    } else {
      await setze({ status: "fehler", meldung: "Von Hand als nicht angekommen vermerkt." });
      await gibFrei(tx, id);
    }
    return true;
  }).catch((error: unknown) => {
    if (isUniqueViolation(error, "openbuch_datev_uebertragungen_eine"))
      throw new DatevError("Gerade läuft eine andere Übertragung an DATEV. Warte, bis sie fertig ist.");
    throw error;
  });
  if (!geaendert) throw new DatevError(GEAENDERT);
}
