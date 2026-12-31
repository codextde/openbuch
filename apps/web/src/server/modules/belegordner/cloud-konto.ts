import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { type Anmeldeclient, type Anmeldung, erneuereToken, gemeinsamBeiGoogle, ZugriffEntzogen } from "../../anbieter-anmeldung.ts";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, type Tx } from "../../db/index.ts";
import { belegordner, belegordnerKonten, type CloudArt } from "../../db/openbuch/belegordner.ts";
import { mailAccounts } from "../../db/openbuch/mail.ts";
import { jeFirma } from "../../firmen/kontext.ts";
import { ANBIETER, type Cloud, cloudVon, dienstVon } from "./cloud-anbieter.ts";
import { OrdnerError } from "./quelle.ts";

/* Konto bei OneDrive, Google Drive oder Dropbox, je Anbieter eines. Alle seine Belegordner nutzen es. */

export interface Kontogeheimnis {
  clientSecret: string;
  refreshToken?: string;
  /** Wann der Refresh-Token gespeichert wurde */
  tokenAm?: string;
  /** Laufende Anmeldung mit ihrem Client; bis sie gelingt, gilt der bisherige */
  anmeldung?: Anmeldung & Anmeldeclient;
}

export type Kontozeile = typeof belegordnerKonten.$inferSelect;

const SYSTEM = "system:belegordner";
const EIN_TAG_MS = 24 * 60 * 60_000;

export const versiegeln = (geheimnis: Kontogeheimnis) => encrypt(Buffer.from(JSON.stringify(geheimnis)));
export function geheimnisVon(row: Pick<Kontozeile, "ciphertext">): Kontogeheimnis | null {
  const text = gespeicherterZugang(row.ciphertext);
  return text === null ? null : (JSON.parse(text) as Kontogeheimnis);
}

export async function kontoZeile(art: CloudArt, q: typeof db | Tx = db): Promise<Kontozeile | undefined> {
  const [row] = await q.select().from(belegordnerKonten).where(eq(belegordnerKonten.id, art));
  return row;
}

/** Zugriffstoken leben wenige Stunden und stehen nur im Speicher */
const zwischenspeicher = jeFirma(() => new Map<CloudArt, { fuer: number; token: string; bis: number }>());

const entzogen = ({ id, adresse }: Kontozeile) =>
  new OrdnerError(
    `${ANBIETER[id].bei} hat den Zugriff auf ${adresse} beendet, etwa weil er dort entzogen oder das Passwort geändert wurde. Melde dich neu an.`,
  );

export async function zugriffstoken(art: CloudArt, abgelehnt?: string, now = new Date()): Promise<string> {
  const { bei } = ANBIETER[art];
  const row = await kontoZeile(art);
  if (!row?.verbundenAm) throw new OrdnerError(`Melde dich zuerst bei ${bei} an.`);
  if (row.entzogenAm) throw entzogen(row);
  const fuer = row.verbundenAm.getTime();
  const da = zwischenspeicher.get(art);
  if (da && da.fuer === fuer && da.bis > now.getTime() && da.token !== abgelehnt) return da.token;
  const geheimnis = geheimnisVon(row);
  if (!geheimnis?.refreshToken) throw new OrdnerError(ZUGANG_UNLESBAR);
  const client = { clientId: row.clientId, clientSecret: geheimnis.clientSecret, tenant: row.tenant };
  const dieses = and(eq(belegordnerKonten.id, art), eq(belegordnerKonten.verbundenAm, row.verbundenAm));
  const neu = await erneuereToken(dienstVon(art, row.tenant), client, geheimnis.refreshToken).catch(async (error: unknown) => {
    if (!(error instanceof ZugriffEntzogen)) throw error;
    await withActor(SYSTEM, (tx) => tx.update(belegordnerKonten).set({ entzogenAm: now }).where(dieses));
    throw entzogen(row);
  });
  // Microsoft liefert jedes Mal einen neuen Refresh-Token, der alte gilt weiter; einmal am Tag gespeichert läuft keiner ab
  if (neu.refresh_token && now.getTime() - Date.parse(geheimnis.tokenAm ?? "1970-01-01") > EIN_TAG_MS) {
    const ciphertext = versiegeln({ ...geheimnis, refreshToken: neu.refresh_token, tokenAm: now.toISOString() });
    await withActor(SYSTEM, (tx) => tx.update(belegordnerKonten).set({ ciphertext }).where(dieses));
  }
  zwischenspeicher.set(art, { fuer, token: neu.access_token, bis: now.getTime() + (neu.expires_in - 60) * 1000 });
  return neu.access_token;
}

export const cloud = (art: CloudArt): Cloud => cloudVon(art, (abgelehnt) => zugriffstoken(art, abgelehnt));

export const ordnerDort = (art: CloudArt, q: typeof db | Tx = db) =>
  q.select({ id: belegordner.id }).from(belegordner).where(eq(belegordner.art, art)).limit(1);

/** Ob der Zugriff auch beim Anbieter zu Ende ist; `geteilt`: Er bleibt, weil das Postfach denselben nutzt */
export interface Trennung {
  widerrufen: boolean;
  geteilt?: true;
}

/** Sendet OpenBuch über dieselbe App und dasselbe Konto bei Google E-Mails, bliebe nach einem Widerruf auch das Postfach ohne Zugriff */
async function mitPostfachGeteilt({ id, clientId, kontoId }: Kontozeile): Promise<boolean> {
  if (id !== "googledrive") return false;
  const m = mailAccounts;
  const [postfach] = await db
    .select({ clientId: m.clientId, accountId: m.accountId })
    .from(m)
    .where(and(eq(m.id, "google"), isNotNull(m.address), isNull(m.revokedAt)));
  return postfach !== undefined && gemeinsamBeiGoogle(postfach, { clientId, accountId: kontoId });
}

/** Beendet den Zugriff einer Anmeldung, die OpenBuch nicht mehr braucht, auch beim Anbieter, wo das geht */
export async function zugriffBeenden(row: Kontozeile): Promise<Trennung> {
  const { clientSecret = "", refreshToken } = geheimnisVon(row) ?? {};
  if (!refreshToken) return { widerrufen: true };
  if (await mitPostfachGeteilt(row)) return { widerrufen: false, geteilt: true };
  return { widerrufen: await ANBIETER[row.id].widerrufen({ clientId: row.clientId, clientSecret, tenant: row.tenant }, refreshToken) };
}

/** Vergisst Client und Zugriff, wenn kein Ordner sie mehr braucht */
export async function kontoTrennen(actor: string, art: CloudArt): Promise<Trennung | null> {
  const row = await withActor(actor, async (tx) => {
    const [zeile] = await tx.select().from(belegordnerKonten).where(eq(belegordnerKonten.id, art)).for("update");
    if (!zeile || (await ordnerDort(art, tx)).length > 0) return null;
    await tx.delete(belegordnerKonten).where(eq(belegordnerKonten.id, art));
    return zeile;
  });
  if (!row) return null;
  zwischenspeicher.delete(art);
  return zugriffBeenden(row);
}
