import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { schema, type Tx } from "./db/index.ts";
import { type KontoLinkArt, openbuchKontoLinks as links } from "./db/openbuch/konto.ts";

/* Wann offene Links zum Zugang (konto-link.ts, passwort-link.ts) vorzeitig enden. Eigene Datei, weil beide sie brauchen */

/** Offene Links einer Art gelten nicht mehr; mit `nach` nur die später angelegten */
export async function verfallenLassen(tx: Tx, userId: string, art: KontoLinkArt, nach?: Date): Promise<void> {
  const spaeter = nach && gt(links.erstelltAt, nach);
  await tx
    .update(links)
    .set({ ablaufAt: sql`now()` })
    .where(and(eq(links.userId, userId), eq(links.art, art), isNull(links.eingeloestAt), gt(links.ablaufAt, sql`now()`), spaeter));
}

/**
 * Nach einem neuen Passwort oder einer Sperre: Was jemand vorher beantragt hat, könnte von fremder Hand sein und führte über eine
 * andere Adresse wieder herein. Der Weg zurück zur alten Anmeldeadresse („email-zurueck“) bleibt.
 */
export async function alleLinksVerfallenLassen(tx: Tx, userId: string): Promise<void> {
  for (const art of ["email", "zweitadresse", "passwort"] as const) await verfallenLassen(tx, userId, art);
  const { passwordResetLinks: l } = schema;
  await tx
    .update(l)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(l.userId, userId), isNull(l.redeemedAt), isNull(l.revokedAt)));
}
