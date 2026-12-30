import { and, eq, ne } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { type FirmenStand, openbuchFirmen as firmen } from "../../db/openbuch/firmen.ts";
import { HAUPT_NR, inZentrale } from "../../firmen/kontext.ts";
import { alleEintraege, firmenNeuLaden } from "../../firmen/verzeichnis.ts";
import { darfAnlegen, FirmenError, firmenAnlegen, kannNeuStarten, legtAn } from "./anlegen.ts";

/* Aufträge und archivierte Firmen für den, der die Installation verwaltet */

export interface FirmenVerwaltung {
  offen: { nr: number; name: string; farbe: string | null; stand: FirmenStand; fehler: string | null }[];
  archiviert: { nr: number; name: string }[];
  /** Eine Datenbank entsteht gerade */
  laeuft: boolean;
  /** Womit es weitergeht, wenn die App selbst keine Datenbank anlegen darf */
  neustart: "knopf" | "von-hand" | null;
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
  return {
    offen,
    archiviert: alle.filter(({ stand }) => stand === "archiviert").map(({ nr, name }) => ({ nr, name })),
    laeuft: legtAn(),
    neustart: wartet ? (kannNeuStarten() ? "knopf" : "von-hand") : null,
  };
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

/** Aus dem Umschalter nehmen und zurückholen. Daten, Belege und Backup bleiben: Die Aufbewahrungsfristen laufen weiter (§ 147 AO) */
export async function firmaArchivieren(actor: string, nr: number, archivieren: boolean): Promise<void> {
  if (nr === HAUPT_NR) throw new FirmenError("Die erste Firma trägt die Installation und lässt sich nicht archivieren.");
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
