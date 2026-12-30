import { eq } from "drizzle-orm";
import { type Bereich, type Rechte, rechteLesen, reicht } from "../../openbuch/rechte/bereiche.ts";
import type { Rolle } from "../../lib/rollen.ts";
import { db, type Db, type Tx } from "../db/index.ts";
import { openbuchRechte } from "../db/openbuch/rechte.ts";
import type { KontoRechte } from "./konto.ts";

/** Gespeicherte Rechte eines Kontos, nur die Bereiche, die seine Rolle haben kann */
export async function gespeicherteRechte(userId: string, role: string, q: Db | Tx = db): Promise<Rechte> {
  const zeilen = await q.select({ bereich: openbuchRechte.bereich, stufe: openbuchRechte.stufe }).from(openbuchRechte).where(eq(openbuchRechte.userId, userId));
  return rechteLesen(role, Object.fromEntries(zeilen.map(({ bereich, stufe }) => [bereich, stufe])));
}

/** Nur lesende Fassung: Was es nur an oder aus gibt, fällt weg */
const nurLesend = (rechte: Rechte): Rechte =>
  Object.fromEntries(
    Object.keys(rechte)
      .filter((bereich) => reicht(rechte, bereich as Bereich, "lesen"))
      .map((bereich) => [bereich, "lesen"]),
  );

/**
 * Rechte für die Sitzung. Die Steuerberatung arbeitet von außen und mit fremden Büchern: Sie schreibt nur nach Anmeldung
 * mit Passkey oder zweitem Faktor. Im SSO-Modus stellt das der Anbieter sicher.
 */
export async function rechteDerSitzung(userId: string, role: Rolle, stark: boolean): Promise<Pick<KontoRechte, "konto" | "rechte" | "schwach">> {
  if (role !== "mitarbeiter" && role !== "steuerberatung") return { konto: role, rechte: {} };
  const rechte = await gespeicherteRechte(userId, role);
  const schwach = role === "steuerberatung" && !stark && Object.values(rechte).includes("bearbeiten");
  return { konto: role, rechte: schwach ? nurLesend(rechte) : rechte, schwach };
}
