import { eq } from "drizzle-orm";
import { type Rechte, rechteLesen, reicht } from "../../../openbuch/rechte/bereiche.ts";
import { umfasst } from "../../../openbuch/rechte/umfang.ts";
import type { Rolle } from "../../../lib/rollen.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { mitarbeiterEinladungen, mitarbeiterZugang } from "../../db/openbuch/mitarbeiter-zugang.ts";
import { openbuchEinladungen } from "../../db/openbuch/rechte.ts";
import { UserError } from "../../errors.ts";
import { gespeicherteRechte } from "../../rechte/sitzung.ts";

/*
 * Wer ohne Inhaber zu sein Zugänge verwaltet (Recht „Zugänge verwalten“), gibt und nimmt nur, was er selbst darf. Sonst
 * käme er über eine Einladung oder einen Passwort-Link an Rechte, die ihm niemand gegeben hat.
 */

/** Worauf sich eine Verwaltung bezieht: ein Konto, eine Einladung oder neue Rechte. Ohne Angabe darf es nur der Inhaber */
export interface Betrifft {
  konto?: string;
  einladung?: string;
  vergibt?: { role: Rolle; rechte: Rechte };
}

/** Wer die eigenen Abrechnungen sieht, sieht Lohndaten: Einen Zugang dazu gibt und verwaltet nur, wer selbst den Lohn sieht */
export const SIEHT_LOHN = { role: "mitarbeiter", rechte: { lohn: "lesen" } } as const;

/** Ob das Konto mit einem Mitarbeiter verbunden ist, auch nach dem Ende */
export async function siehtUnterlagen(userId: string, q: Db | Tx = db): Promise<boolean> {
  const [zeile] = await q.select({ id: mitarbeiterZugang.id }).from(mitarbeiterZugang).where(eq(mitarbeiterZugang.id, userId));
  return zeile !== undefined;
}

async function rechteDes(tx: Tx, { konto, einladung, vergibt }: Betrifft): Promise<{ role: Rolle; rechte: Rechte }[]> {
  const ziele = vergibt ? [vergibt] : [];
  if (konto) {
    const [row] = await tx.select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, konto));
    if (row?.role) ziele.push({ role: row.role, rechte: await gespeicherteRechte(konto, row.role, tx) });
    if (await siehtUnterlagen(konto, tx)) ziele.push(SIEHT_LOHN);
  }
  if (einladung) {
    const [row] = await tx
      .select({ role: schema.invitations.role, rechte: openbuchEinladungen.rechte })
      .from(schema.invitations)
      .leftJoin(openbuchEinladungen, eq(openbuchEinladungen.id, schema.invitations.id))
      .where(eq(schema.invitations.id, einladung));
    if (row) ziele.push({ role: row.role, rechte: rechteLesen(row.role, row.rechte ?? {}) });
    const [unterlagen] = await tx.select({ id: mitarbeiterEinladungen.id }).from(mitarbeiterEinladungen).where(eq(mitarbeiterEinladungen.id, einladung));
    if (unterlagen) ziele.push(SIEHT_LOHN);
  }
  return ziele;
}

/** Lässt eine Verwaltung nur zu, wenn das handelnde Konto Inhaber ist oder das Recht hat und nicht über seines hinausgeht */
export async function pruefeBefugnis(tx: Tx, actor: string, betrifft: Betrifft | undefined): Promise<void> {
  const [acting] = await tx.select({ role: schema.user.role, lockedAt: schema.user.lockedAt }).from(schema.user).where(eq(schema.user.id, actor));
  if (acting?.role === "inhaber" && !acting.lockedAt) return;
  const eigene = acting?.role && !acting.lockedAt ? await gespeicherteRechte(actor, acting.role, tx) : {};
  if (!betrifft || !reicht(eigene, "zugaenge", "bearbeiten")) throw new UserError("Zugänge verwaltet nur ein aktiver Inhaber.");
  const ziele = await rechteDes(tx, betrifft);
  if (!ziele.every(({ role, rechte }) => umfasst(eigene, role, rechte)))
    throw new UserError("Du kannst nur Zugänge verwalten, die nicht mehr dürfen als du. Das macht ein Inhaber.");
}
