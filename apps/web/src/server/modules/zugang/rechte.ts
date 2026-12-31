import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type Bereich, BEREICH_LISTE, gleicheRechte, type Rechte, rechteLesen, reicht } from "../../../openbuch/rechte/bereiche.ts";
import type { Rolle } from "../../../lib/rollen.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { mitarbeiterEinladungen } from "../../db/openbuch/mitarbeiter-zugang.ts";
import { openbuchEinladungen, openbuchRechte } from "../../db/openbuch/rechte.ts";
import { requireFreshLogin } from "../../frische-anmeldung.ts";
import { schreibeRechte } from "../../rechte/schreiben.ts";
import { gespeicherteRechte } from "../../rechte/sitzung.ts";
import { siehtUnterlagen } from "./befugnis.ts";
import { lockLocalAccount, withManagement, ZugangError } from "./verwaltung.ts";

/** Rechte aus einem Formular: Unbekanntes fällt weg, welche Bereiche gelten, entscheidet die Rolle (`rechteLesen`) */
export const rechteSchema = z.partialRecord(z.enum(BEREICH_LISTE as [Bereich, ...Bereich[]]), z.enum(["lesen", "bearbeiten"]));

export const rechteInputSchema = z.object({
  userId: z.string().min(1).max(100),
  role: z.enum(["steuerberatung", "vertrieb", "mitarbeiter"]),
  rechte: rechteSchema,
});

/** Rechte für eine Rolle prüfen: Mitarbeiter ohne ein einziges Recht könnten sich nur anmelden, außer sie sehen die eigenen Unterlagen */
export function rechteFuerRolle(role: Rolle, eingabe: Rechte, unterlagen = false): Rechte {
  const rechte = rechteLesen(role, eingabe);
  if (role === "mitarbeiter" && !unterlagen && Object.keys(rechte).length === 0) throw new ZugangError("Wähle mindestens ein Recht.");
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
  const neu = rechteFuerRolle(role, eingabe.rechte, await siehtUnterlagen(userId));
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
      // Wer den alten Link für sein Passwort kennt, käme sonst mit den neuen Rechten herein
      await zieheZurueck(tx, { zugang: userId });
      if (alt.zugaenge && (konto.role !== role || kommtDazu(neu, alt))) await zieheZurueck(tx, { von: userId });
      return { geaendert: true };
    },
    { konto: userId, vergibt: { role, rechte: neu } },
  );
}

/**
 * Zieht offene Links zurück: den für das Passwort eines Zugangs oder, wenn jemand, der Zugänge verwaltet, Rechte verliert, alles,
 * was er erzeugt hat. Damit ließe er sonst jemanden mit Rechten herein, die er selbst nicht mehr hat.
 */
export async function zieheZurueck(tx: Tx, wessen: { zugang: string } | { von: string }) {
  const { invitations: i, passwordResetLinks: l } = schema;
  if ("von" in wessen)
    await tx
      .update(i)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(i.createdBy, wessen.von), isNull(i.acceptedAt), isNull(i.revokedAt)));
  await tx
    .update(l)
    .set({ revokedAt: sql`now()` })
    .where(and("von" in wessen ? eq(l.createdBy, wessen.von) : eq(l.userId, wessen.zugang), isNull(l.redeemedAt), isNull(l.revokedAt)));
}

/**
 * Rechte aller Konten und offenen Einladungen, für die Karte Zugänge. Ohne `mitLohn` fehlt bei der Einladung eines Mitarbeiters zu seinen
 * Unterlagen, an wen sie ging.
 */
export async function rechteUebersicht(mitLohn: boolean) {
  const [zeilen, einladungen] = await Promise.all([
    db.select({ userId: openbuchRechte.userId, bereich: openbuchRechte.bereich, stufe: openbuchRechte.stufe }).from(openbuchRechte),
    db
      .select({ einladung: openbuchEinladungen, unterlagen: mitarbeiterEinladungen.id })
      .from(openbuchEinladungen)
      .leftJoin(mitarbeiterEinladungen, eq(mitarbeiterEinladungen.id, openbuchEinladungen.id)),
  ]);
  const konten: Record<string, Rechte> = Object.fromEntries(
    [...new Set(zeilen.map((zeile) => zeile.userId))].map((id) => [
      id,
      Object.fromEntries(zeilen.filter((zeile) => zeile.userId === id).map(({ bereich, stufe }) => [bereich, stufe])),
    ]),
  );
  const ohneEmpfaenger = { email: null, versandtAt: null };
  return {
    konten,
    einladungen: Object.fromEntries(
      einladungen.map(({ einladung: { id, ...rest }, unterlagen }) => [id, unterlagen && !mitLohn ? { ...rest, ...ohneEmpfaenger } : rest]),
    ),
  };
}
