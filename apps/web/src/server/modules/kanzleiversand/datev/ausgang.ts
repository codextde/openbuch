import { and, eq, inArray, ne } from "drizzle-orm";
import { formatDateTime } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import type { db, Tx } from "../../../db/index.ts";
import { datevStapelbuchungen, datevUebertragungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import type { Auftrag } from "./api.ts";
import type { Uebertragung } from "./belege.ts";
import type { DatevFehler } from "./fehler.ts";
import { SYSTEM } from "./konto.ts";
import { nachsehenBis } from "./offene.ts";
import { imExportprotokoll } from "./uebertragung.ts";

/*
 * Wie eine Übertragung endet. „uebertragen“ heißt bewiesen: Der Auftrag ist fertig, trägt unsere Kennung und hat so viele Buchungssätze
 * wie unser Stapel. Alles andere ist abgelehnt oder offen, und Offenes entscheidet ein Mensch.
 */

const u = datevUebertragungen;
const s = datevStapelbuchungen;
const STUNDE = 60 * 60_000;

type Werte = Partial<typeof datevUebertragungen.$inferInsert>;
export type Grund = Pick<DatevFehler, "text" | "hilfe"> & { code: string | null };

/** Ändert nur, was noch in diesem Stand ist; null = ein anderer Lauf oder ein Mensch war schneller */
export const aendere = (zeile: Uebertragung, werte: Werte, danach?: (tx: Tx, neu: Uebertragung) => Promise<unknown>): Promise<Uebertragung | null> =>
  withActor(SYSTEM, async (tx) => {
    const [neu] = await tx
      .update(u)
      .set(werte)
      .where(and(eq(u.id, zeile.id), eq(u.status, zeile.status)))
      .returning();
    if (neu) await danach?.(tx, neu);
    return neu ?? null;
  });

export const spaeter = (ms: number, werte: Werte = {}): Werte => ({ naechsterLauf: new Date(Date.now() + ms), arbeitetBis: null, ...werte });

const beendet = ({ fertigAm }: Uebertragung): Werte => ({
  ...{ fertigAm: fertigAm ?? new Date(), arbeitetBis: null, nachsehenBis: null, entschiedenVon: null, entschiedenAm: null },
});

/** Sicher nicht bei DATEV: Die Buchungen sind wieder frei */
export const scheitern = (zeile: Uebertragung, { code, text, hilfe }: Grund, werte: Werte = {}) =>
  aendere(zeile, { ...beendet(zeile), status: "fehler", code, meldung: text, hilfe, ...werte }).then(() => null);

/** DATEV nennt keinen Ausgang: Ein Mensch entscheidet, und OpenBuch sieht einige Tage weiter nach */
export const ungewiss = (zeile: Uebertragung, meldung: string) =>
  aendere(zeile, { ...beendet(zeile), ...spaeter(STUNDE), status: "ungewiss", code: null, hilfe: null, meldung, nachsehenBis: nachsehenBis() }).then(
    () => null,
  );

/** Andere Übertragungen mit denselben Buchungen in diesen Ständen */
export function mitDenselben(q: typeof db | Tx, { id, umgebung, mandant }: Uebertragung, staende: Uebertragungsstand[]): Promise<Uebertragung[]> {
  const eigene = q.select({ id: s.buchungId }).from(s).where(eq(s.uebertragungId, id));
  const dieselben = q.select({ id: s.uebertragungId }).from(s).where(inArray(s.buchungId, eigene));
  const diese = [ne(u.id, id), eq(u.umgebung, umgebung), eq(u.mandant, mandant), inArray(u.id, dieselben)];
  return q
    .select()
    .from(u)
    .where(and(...diese, inArray(u.status, staende)));
}

export const gesendetAm = ({ uebergebenAm, erstelltAm }: Uebertragung) => formatDateTime(uebergebenAm ?? erstelltAm);

/** Liegen dieselben Buchungen zweimal bei DATEV, muss der ältere Stapel weg: Der neuere enthält alles aus ihm und was dazukam */
export async function markiereDoppelte(tx: Tx, zeile: Uebertragung): Promise<void> {
  const alle = [zeile, ...(await mitDenselben(tx, zeile, ["uebertragen", "bestaetigt"]))].toSorted((a, b) => a.erstelltAm.getTime() - b.erstelltAm.getTime());
  const bleibt = alle.pop()!;
  for (const alt of alle) {
    const meldung = `Diese Buchungen hat DATEV zweimal. Die Kanzlei muss den Stapel ${alt.dateiname ?? ""} löschen, den OpenBuch am ${gesendetAm(alt)} gesendet hat (Reference-Id ${alt.id}). Der vom ${gesendetAm(bleibt)} bleibt.`;
    await tx.update(u).set({ status: "doppelt", code: null, hilfe: null, meldung, entschiedenVon: null, entschiedenAm: null }).where(eq(u.id, alt.id));
  }
}

/** Warum „fertig“ bei DATEV nicht genügt; null = bewiesen */
function einwand(zeile: Uebertragung, { stand, referenz, saetze }: Auftrag): string | null {
  const erwartet = zeile.saetze;
  if (stand === "abgelehnt") return `DATEV hat den Stapel abgelehnt, nennt aber ${saetze} übernommene Buchungssätze. Sieh mit der Kanzlei nach, was da ist.`;
  if (referenz !== zeile.id) return "DATEV nennt zu diesem Auftrag eine andere Kennung. OpenBuch kann nicht prüfen, ob es dieser Stapel ist.";
  if (erwartet === null)
    return `DATEV hat diesen Stapel${saetze === null ? "" : ` mit ${saetze} Buchungssätzen`}. Wie viele es sein müssten, steht hier nicht: OpenBuch kann nicht prüfen, ob alle da sind.`;
  if (saetze === null) return `DATEV hat den Stapel, nennt aber keine Zahl. OpenBuch kann nicht prüfen, ob alle ${erwartet} Buchungssätze da sind.`;
  return saetze === erwartet ? null : `DATEV hat ${saetze} statt ${erwartet} Buchungssätze übernommen. Sieh mit der Kanzlei nach, was fehlt.`;
}

/** Ein Auftrag, mit dem DATEV fertig ist, gleich nach dem Senden oder Tage später gefunden */
export async function auftragsende(zeile: Uebertragung, auftrag: Auftrag): Promise<null> {
  if (auftrag.stand === "abgelehnt" && !auftrag.saetze)
    return scheitern(zeile, auftrag.grund ?? { code: null, text: "DATEV hat den Stapel abgelehnt.", hilfe: null });
  const meldung = einwand(zeile, auftrag);
  const status = meldung === null ? "uebertragen" : "ungewiss";
  const werte: Werte = { ...beendet(zeile), status, code: null, hilfe: null, meldung, uebergebenAm: zeile.uebergebenAm ?? auftrag.am ?? new Date() };
  await aendere(zeile, werte, async (tx, neu) => {
    // Was ein Mensch als angekommen vermerkt hat, steht dort schon
    if (status === "uebertragen" && zeile.status !== "bestaetigt") await imExportprotokoll(tx, neu);
    await markiereDoppelte(tx, neu);
  });
  return null;
}
