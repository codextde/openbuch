import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type Bereich, BEREICH_LISTE, gleicheRechte, type Rechte, rechteLesen, reicht } from "../../../openbuch/rechte/bereiche.ts";
import type { Rolle } from "../../../lib/rollen.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openbuchEinladungen, openbuchRechte } from "../../db/openbuch/rechte.ts";
import { requireFreshLogin } from "../../frische-anmeldung.ts";
import { schreibeRechte } from "../../rechte/schreiben.ts";
import { gespeicherteRechte } from "../../rechte/sitzung.ts";
import { lockLocalAccount, withManagement, ZugangError } from "./verwaltung.ts";

/** Rechte aus einem Formular: Unbekanntes fällt weg, welche Bereiche gelten, entscheidet die Rolle (`rechteLesen`) */
export const rechteSchema = z.partialRecord(z.enum(BEREICH_LISTE as [Bereich, ...Bereich[]]), z.enum(["lesen", "bearbeiten"]));

export const rechteInputSchema = z.object({
  userId: z.string().min(1).max(100),
  role: z.enum(["steuerberatung", "vertrieb", "mitarbeiter"]),
  rechte: rechteSchema,
});

/** Rechte für eine Rolle prüfen: Mitarbeiter ohne ein einziges Recht könnten sich nur anmelden */
export function rechteFuerRolle(role: Rolle, eingabe: Rechte): Rechte {
  const rechte = rechteLesen(role, eingabe);
  if (role === "mitarbeiter" && Object.keys(rechte).length === 0) throw new ZugangError("Wähle mindestens ein Recht.");
  return rechte;
}

const kommtDazu = (alt: Rechte, neu: Rechte) => BEREICH_LISTE.some((bereich) => neu[bereich] && !reicht(alt, bereich, neu[bereich]));

/**
 * Rolle und Rechte eines anderen Zugangs ändern, zwischen allen Rollen außer Inhaber. Wer Rechte dazugibt, muss sich
 * gerade angemeldet haben wie beim Einladen; wegnehmen geht immer.
 */
export async function aendereRechte(actor: { id: string; signedInAt: Date }, eingabe: z.output<typeof rechteInputSchema>): Promise<{ geaendert: boolean }> {
  const { userId, role } = eingabe;
  if (userId === actor.id) throw new ZugangError("Die eigenen Rechte änderst du nicht selbst; das macht ein anderer.");
  const neu = rechteFuerRolle(role, eingabe.rechte);
  return withManagement(
    actor.id,
    async (tx) => {
      const konto = await lockLocalAccount(tx, userId);
      if (konto.role === "inhaber") throw new ZugangError("Ein Inhaber hat immer alle Rechte.");
      const alt = await gespeicherteRechte(userId, konto.role, tx);
      if (konto.role === role && gleicheRechte(alt, neu)) return { geaendert: false };
      if (konto.role !== role || kommtDazu(alt, neu)) requireFreshLogin(actor.signedInAt, "Rechte gibst du");
      // Erst weg, was die neue Rolle nicht haben kann, dann die Rolle, dann das Neue: Der Trigger prüft Rechte gegen die Rolle
      await schreibeRechte(tx, userId, alt, konto.role === role ? neu : {});
      if (konto.role !== role) {
        await tx.update(schema.user).set({ role }).where(eq(schema.user.id, userId));
        await schreibeRechte(tx, userId, {}, neu);
      }
      if (alt.zugaenge && !neu.zugaenge) await zieheEinladungenZurueck(tx, userId);
      return { geaendert: true };
    },
    { konto: userId, vergibt: { role, rechte: neu } },
  );
}

/** Wer keine Zugänge mehr verwaltet, soll auch über früher erzeugte Links niemanden mehr hereinlassen */
async function zieheEinladungenZurueck(tx: Tx, createdBy: string) {
  const { invitations: i, passwordResetLinks: l } = schema;
  await tx
    .update(i)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(i.createdBy, createdBy), isNull(i.acceptedAt), isNull(i.revokedAt)));
  await tx
    .update(l)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(l.createdBy, createdBy), isNull(l.redeemedAt), isNull(l.revokedAt)));
}

/** Rechte aller Konten und offenen Einladungen, für die Karte Zugänge */
export async function rechteUebersicht() {
  const [zeilen, einladungen] = await Promise.all([
    db.select({ userId: openbuchRechte.userId, bereich: openbuchRechte.bereich, stufe: openbuchRechte.stufe }).from(openbuchRechte),
    db.select().from(openbuchEinladungen),
  ]);
  const konten: Record<string, Rechte> = Object.fromEntries(
    [...new Set(zeilen.map((zeile) => zeile.userId))].map((id) => [
      id,
      Object.fromEntries(zeilen.filter((zeile) => zeile.userId === id).map(({ bereich, stufe }) => [bereich, stufe])),
    ]),
  );
  return { konten, einladungen: Object.fromEntries(einladungen.map(({ id, ...rest }) => [id, rest])) };
}
