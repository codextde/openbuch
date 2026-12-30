import { and, eq, ne } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { readHealth } from "../../db/health.ts";
import { type FirmenStand, openbuchFirmen as firmen } from "../../db/openbuch/firmen.ts";
import { HAUPT_NR, inFirma, inZentrale } from "../../firmen/kontext.ts";
import { alleEintraege, firmenNeuLaden } from "../../firmen/verzeichnis.ts";
import { darfFirmenVerwalten } from "../../firmen/zugang.ts";
import { darfAnlegen, FirmenError, firmenAnlegen, kannNeuStarten, legtAn } from "./anlegen.ts";
import { firmenUeberblick } from "./ueberblick.ts";

/* Aufträge und archivierte Firmen für den, der die Installation verwaltet */

export interface FirmenVerwaltung {
  offen: { nr: number; name: string; farbe: string | null; stand: FirmenStand; fehler: string | null }[];
  archiviert: { nr: number; name: string }[];
  /** Eine Datenbank entsteht gerade */
  laeuft: boolean;
  /** Womit es weitergeht, wenn die App selbst keine Datenbank anlegen darf; „extern“: Der eigene Dienst migriert (HABEN_MIGRATION) */
  neustart: "knopf" | "von-hand" | "extern" | null;
}

/** Vor der zweiten Firma stehen Bestellungen in der Datenbank der ersten */
async function eintraege() {
  const verzeichnis = await alleEintraege();
  if (verzeichnis.length > 0) return verzeichnis;
  const { nr, kennung, name, farbe, stand, fehler } = firmen;
  return inZentrale(() => db.select({ nr, kennung, name, farbe, stand, fehler }).from(firmen).orderBy(nr));
}

export async function firmenVerwaltung(): Promise<FirmenVerwaltung> {
  const alle = await eintraege();
  const offen = alle
    .filter(({ stand }) => stand === "bestellt" || stand === "bereit")
    .map(({ nr, name, farbe, stand, fehler }) => ({ nr, name, farbe, stand, fehler }));
  const wartet = offen.some(({ stand }) => stand === "bestellt") && !(await darfAnlegen());
  const weiter = process.env.HABEN_MIGRATION === "extern" ? "extern" : kannNeuStarten() ? "knopf" : "von-hand";
  return {
    offen,
    archiviert: alle.filter(({ stand }) => stand === "archiviert").map(({ nr, name }) => ({ nr, name })),
    laeuft: legtAn(),
    neustart: wartet ? weiter : null,
  };
}

/**
 * Seite „Alle Firmen“. Erst die Aufträge, dann die Liste: Wird eine Firma genau dazwischen fertig, stünde sie andersherum in keinem von
 * beiden, und die Seite fragte nicht mehr nach.
 */
export async function firmenSeite(userId: string) {
  const verwaltung = (await darfFirmenVerwalten(userId)) ? await firmenVerwaltung() : null;
  return { verwaltung, firmen: await firmenUeberblick(userId) };
}

/** Nach einem Fehler: Der Auftrag bleibt, jeder Schritt schaut selbst, was schon da ist */
export async function firmaWiederholen(actor: string, nr: number): Promise<void> {
  await inZentrale(() =>
    withActor(actor, (tx) =>
      tx
        .update(firmen)
        .set({ fehler: null })
        .where(and(eq(firmen.nr, nr), ne(firmen.stand, "aktiv"))),
    ),
  );
  void firmenAnlegen();
}

/** Beim Start hält eine archivierte Firma niemanden auf; ihre Datenbank kann deshalb fehlen oder auf einem alten Stand sein */
async function verlangeBereit(nr: number): Promise<void> {
  const firma = (await alleEintraege()).find((eintrag) => eintrag.nr === nr);
  const stand = firma && (await inFirma(firma, () => readHealth(db.$client, AbortSignal.timeout(5000))));
  if (stand === "database") throw new FirmenError("Die Datenbank dieser Firma antwortet nicht. Der Grund steht im Log von OpenBuch.");
  if (stand === "migrations")
    throw new FirmenError("Die Datenbank dieser Firma ist nicht auf dem Stand dieser Version. Starte OpenBuch neu und versuch es noch einmal.");
}

/** Aus dem Umschalter nehmen und zurückholen. Daten, Belege und Backup bleiben: Die Aufbewahrungsfristen laufen weiter (§ 147 AO) */
export async function firmaArchivieren(actor: string, nr: number, archivieren: boolean): Promise<void> {
  if (nr === HAUPT_NR) throw new FirmenError("Die erste Firma trägt die Installation und lässt sich nicht archivieren.");
  if (!archivieren) await verlangeBereit(nr);
  const [von, nach] = archivieren ? (["aktiv", "archiviert"] as const) : (["archiviert", "aktiv"] as const);
  const geaendert = await inZentrale(() =>
    withActor(actor, (tx) =>
      tx
        .update(firmen)
        .set({ stand: nach, archiviertAm: archivieren ? new Date() : null })
        .where(and(eq(firmen.nr, nr), eq(firmen.stand, von)))
        .returning({ nr: firmen.nr }),
    ),
  );
  if (geaendert.length === 0) throw new FirmenError("Diese Firma steht nicht mehr so da. Lade die Seite neu.");
  await firmenNeuLaden();
}
