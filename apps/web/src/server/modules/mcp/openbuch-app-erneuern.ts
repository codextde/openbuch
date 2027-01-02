import { eq, and, sql } from "drizzle-orm";
import { appRechte, type AppVerbindung, verbindungZu } from "../../app-geraete.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { appErneuerungen as erneuerungen } from "../../db/openbuch/app.ts";
import { hashSecret, OAuthError, type OAuthClient } from "./oauth-clients.ts";
import { findReused, issueTokens, revokeReused } from "./oauth-refresh.ts";

const t = schema.mcpTokens;

/** So lange darf die App nach einer verlorenen Antwort dasselbe Refresh-Token noch einmal einlösen */
const KULANZ_MS = 10 * 60_000;

/**
 * Erneuerung für die OpenBuch-App. Anders als bei jeder anderen App darf das zuletzt getauschte Refresh-Token zehn Minuten lang noch
 * einmal kommen, solange niemand ein Token aus der Antwort darauf benutzt hat: Im Tunnel geht die Antwort verloren, und das Gerät
 * hätte sonst nichts mehr in der Hand. Das verlorene Paar gilt dann nicht mehr; taucht es doch noch auf, endet die Verbindung.
 */
export async function erneuereApp(client: OAuthClient, form: URLSearchParams, now: Date) {
  const vorgelegt = hashSecret(form.get("refresh_token") ?? "");
  const ungueltig = new OAuthError("invalid_grant", "Die Verbindung gilt nicht mehr.");
  const [kandidat] = await db
    .select({ id: t.id })
    .from(t)
    .leftJoin(erneuerungen, eq(erneuerungen.tokenId, t.id))
    .where(and(eq(t.oauthClientId, client.id), sql`${vorgelegt} in (${t.refreshHash}, ${erneuerungen.vorherHash})`));
  const verbindung = kandidat && (await verbindungZu(kandidat.id, now));
  const antwort = verbindung && (await tausche(verbindung, vorgelegt, now));
  if (antwort) return antwort;
  const mehrfach = await findReused(client, vorgelegt);
  if (mehrfach) await revokeReused(mehrfach, now);
  throw ungueltig;
}

/** Unter der Sperre der Zeile, damit von zwei gleichzeitigen Anfragen die zweite sieht, was die erste getan hat; null, wenn das Token nicht mehr zählt */
async function tausche({ id, person }: AppVerbindung, vorgelegt: string, now: Date) {
  return withActor("system:oauth", async (tx) => {
    const [token] = await tx.select({ refreshHash: t.refreshHash, scopes: t.scopes, revokedAt: t.revokedAt }).from(t).where(eq(t.id, id)).for("update");
    const [vorher] = await tx.select().from(erneuerungen).where(eq(erneuerungen.tokenId, id));
    if (!token?.refreshHash || token.revokedAt) return null;
    const nochmal = vorher?.vorherHash === vorgelegt && !vorher.benutzt && vorher.erneuertAt.getTime() > now.getTime() - KULANZ_MS;
    if (token.refreshHash !== vorgelegt && !nochmal) return null;
    const neu = issueTokens(now, appRechte(person, token.scopes));
    await tx.update(t).set(neu.columns).where(eq(t.id, id));
    // Verbraucht ist, was bis eben galt: das vorgelegte Token oder, beim zweiten Mal, das aus der verlorenen Antwort
    await tx.insert(schema.mcpUsedRefreshTokens).values({ hash: token.refreshHash, tokenId: id });
    const stand = { vorherHash: vorgelegt, erneuertAt: nochmal ? vorher.erneuertAt : now, benutzt: false };
    await tx
      .insert(erneuerungen)
      .values({ tokenId: id, ...stand })
      .onConflictDoUpdate({ target: erneuerungen.tokenId, set: stand });
    return neu.response;
  });
}
