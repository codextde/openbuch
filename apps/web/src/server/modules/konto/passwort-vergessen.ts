import { rateLimitKey } from "@speicherstadt/auth-security/ip";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { openbuchKontoLinks as links, openbuchZweitadressen } from "../../db/openbuch/konto.ts";
import { neuerKontoLink } from "../../konto-link.ts";
import { LINK_MINUTEN, linkweg, schickeNebenbei, schickeZumKonto, seite } from "./post.ts";

/*
 * „Passwort vergessen?“ auf der Anmeldeseite, auch für Inhaber. Die Antwort ist für bekannte und unbekannte Adressen
 * dieselbe und wartet nicht auf den Versand, sonst verriete ihre Dauer, ob es den Zugang gibt.
 */

const JE_ADRESSE = 10;
const JE_KONTO = 3;
const STUNDE = 3_600_000;
const anfragen = new Map<string, number[]>();

/** Höchstens zehn Anfragen je Stunde und Client-Adresse (IPv6 je /64), im Speicher wie bei Better Auth */
function zuViele(ip: string, jetzt: number): boolean {
  for (const [key, zeiten] of anfragen) if (zeiten.every((zeit) => jetzt - zeit >= STUNDE)) anfragen.delete(key);
  const letzte = (anfragen.get(ip) ?? []).filter((zeit) => jetzt - zeit < STUNDE);
  if (letzte.length >= JE_ADRESSE) return true;
  anfragen.set(ip, [...letzte, jetzt]);
  return false;
}

export function anfragenVergessenForTests(): void {
  anfragen.clear();
}

/** Nimmt die Anfrage an; false nur bei zu vielen aus derselben Quelle */
export function passwortVergessen(email: string, ip: string | null, jetzt = Date.now()): boolean {
  if (zuViele(rateLimitKey(ip ?? "") ?? "unbekannt", jetzt)) return false;
  schickeNebenbei(() => sendeLink(email));
  return true;
}

export async function sendeLink(email: string): Promise<void> {
  const [konto] = await db
    .select({ id: schema.user.id, email: schema.user.email, nurPasskey: schema.user.passwordLoginDisabledAt, zweite: openbuchZweitadressen.email })
    .from(schema.user)
    .leftJoin(openbuchZweitadressen, eq(openbuchZweitadressen.id, schema.user.id))
    .where(and(eq(sql`lower(${schema.user.email})`, email.trim().toLowerCase()), isNull(schema.user.lockedAt), isNotNull(schema.user.role)));
  const weg = konto && (await linkweg(konto.id));
  if (!weg) return;
  const token = await withActor(konto.id, async (tx) => {
    await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, konto.id)).for("update");
    const bisher = await tx
      .select({ id: links.id })
      .from(links)
      .where(and(eq(links.userId, konto.id), eq(links.art, "passwort"), gt(links.erstelltAt, sql`now() - interval '1 hour'`)));
    return bisher.length < JE_KONTO ? neuerKontoLink(tx, konto.id, "passwort", konto.email, LINK_MINUTEN.passwort, weg.mitlesbar) : null;
  });
  if (!token) return;
  const absaetze = konto.nurPasskey
    ? [
        "Hallo,",
        "für deinen Zugang zu OpenBuch wurde ein neues Passwort angefordert. Dein Zugang meldet sich aber nur mit einem Passkey an, ein Passwort lässt sich deshalb per E-Mail nicht setzen.",
        "Nimm einen deiner anderen Passkeys. Hast du keinen mehr, lässt ein Inhaber die Anmeldung mit Passwort wieder zu; bei einem Inhaber geht das mit einem Befehl auf dem Server.",
        "Warst du das nicht, musst du nichts tun.",
      ]
    : [
        "Hallo,",
        "über diesen Link setzt du ein neues Passwort für OpenBuch. Er gilt einmal und 30 Minuten:",
        seite(`/passwort-neu/${token}`),
        "Danach bist du auf allen Geräten abgemeldet. Passkeys und Authenticator-App bleiben, wie sie sind.",
        "Warst du das nicht, musst du nichts tun: Dein Passwort bleibt gültig.",
      ];
  // Beide Adressen bekommen denselben Link; wer ihn zuerst öffnet, setzt das Passwort
  for (const an of new Set([konto.email, ...(konto.zweite ? [konto.zweite] : [])])) await schickeZumKonto(konto.id, an, "OpenBuch: Neues Passwort", absaetze);
}
