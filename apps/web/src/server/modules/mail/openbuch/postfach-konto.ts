import { and, eq, isNotNull } from "drizzle-orm";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../../crypto.ts";
import { withActor } from "../../../db/actor.ts";
import { db, type schema, type Tx } from "../../../db/index.ts";
import { mailAccounts } from "../../../db/openbuch/mail.ts";
import { jeFirma } from "../../../firmen/kontext.ts";
import { MailError } from "../errors.ts";
import { ANBIETER_NAME, erneuereToken, type Postfachanbieter, type Postfachclient, widerrufe, ZugriffEntzogen } from "./postfach-anbieter.ts";

/*
 * Verbundenes Postfach bei Google oder Microsoft. Der Zugang steht in openbuch_mail_accounts, die übrigen Angaben (Absendername, Erinnerungen,
 * Vorlagen) in mail_settings, deren Zeile dann wie beim Zugang der Instanz keinen eigenen Zugang hat (transport „instance“).
 */

export interface Postfachgeheimnis {
  clientSecret: string;
  refreshToken?: string;
  /** Wann der Refresh-Token gespeichert wurde */
  tokenAm?: string;
  /** Laufende Anmeldung, einmal verwendbar und an den Inhaber gebunden, der sie begonnen hat */
  anmeldung?: { state: string; verifier: string; actor: string; bis: string };
}

export interface Postfach {
  provider: Postfachanbieter;
  address: string;
  /** Der Anbieter hat den Zugriff beendet; bis zum neuen Verbinden geht nichts hinaus */
  entzogen: boolean;
}

export type Kontozeile = typeof mailAccounts.$inferSelect;

export const versiegeln = (geheimnis: Postfachgeheimnis) => encrypt(Buffer.from(JSON.stringify(geheimnis)));
export function geheimnisVon(row: Pick<Kontozeile, "ciphertext">): Postfachgeheimnis | null {
  const text = gespeicherterZugang(row.ciphertext);
  return text === null ? null : (JSON.parse(text) as Postfachgeheimnis);
}

const verbunden = isNotNull(mailAccounts.address);

export async function verbundenesKonto(q: typeof db | Tx = db) {
  const [row] = await q.select().from(mailAccounts).where(verbunden);
  return row;
}

type Einstellungszeile = typeof schema.mailSettings.$inferSelect;

/** Einstellungen ohne eigenen Zugang, ergänzt um das verbundene Postfach; null ohne eines */
export async function mitPostfach(row: Einstellungszeile) {
  const konto = await verbundenesKonto();
  if (!konto) return null;
  const postfach: Postfach = { provider: konto.id, address: konto.address!, entzogen: konto.revokedAt !== null };
  // Beide Anbieter legen Gesendetes selbst ab. Microsoft sendet über Graph mit denselben Grenzen für Anhänge
  return { ...row, transport: konto.id === "google" ? ("smtp" as const) : ("graph" as const), sentFolder: "", fromAddress: konto.fromAddress!, postfach };
}

/** Verbindung lösen, der eingetragene Client bleibt; liefert, was beim Anbieter noch zu widerrufen ist */
export async function loesePostfach(tx: Tx): Promise<{ provider: Postfachanbieter; address: string; refreshToken: string | undefined } | null> {
  const [row] = await tx.select().from(mailAccounts).where(verbunden).for("update");
  if (!row) return null;
  const { clientSecret = "", refreshToken } = geheimnisVon(row) ?? {};
  await tx
    .update(mailAccounts)
    .set({ ...GETRENNT, ciphertext: versiegeln({ clientSecret }), updatedAt: new Date() })
    .where(eq(mailAccounts.id, row.id));
  return { provider: row.id, address: row.address!, refreshToken };
}
const GETRENNT = { address: null, accountId: null, fromAddress: null, connectedAt: null, revokedAt: null };

export async function nachDemLoesen(weg: Awaited<ReturnType<typeof loesePostfach>>): Promise<boolean> {
  zwischenspeicher.clear();
  return weg?.refreshToken ? widerrufe(weg.provider, weg.refreshToken) : false;
}

export async function trennePostfach(actor: string) {
  const weg = await withActor(actor, loesePostfach);
  if (!weg) throw new MailError("Es ist kein Postfach verbunden.");
  return { provider: weg.provider, address: weg.address, widerrufen: await nachDemLoesen(weg) };
}

/** Zugriffstoken leben höchstens eine Stunde und stehen nur im Speicher */
const zwischenspeicher = jeFirma(() => new Map<Postfachanbieter, { fuer: number; token: string; bis: number }>());
export const verwerfeToken = (provider: Postfachanbieter) => zwischenspeicher.delete(provider);

const entzogen = ({ id, address }: Kontozeile) =>
  new MailError(
    `${ANBIETER_NAME[id]} hat den Zugriff auf ${address} beendet, etwa weil er dort entzogen oder das Passwort geändert wurde. Verbinde das Postfach unter Einstellungen › E-Mail neu.`,
  );

const EIN_TAG_MS = 24 * 60 * 60_000;

export async function zugriffstoken(provider: Postfachanbieter, now = new Date()): Promise<string> {
  const row = await verbundenesKonto();
  if (row?.id !== provider) throw new MailError("Das Postfach ist nicht mehr verbunden.");
  if (row.revokedAt) throw entzogen(row);
  const fuer = row.connectedAt!.getTime();
  const da = zwischenspeicher.get(provider);
  if (da && da.fuer === fuer && da.bis > now.getTime()) return da.token;
  const geheimnis = geheimnisVon(row);
  if (!geheimnis?.refreshToken) throw new MailError(ZUGANG_UNLESBAR);
  const client: Postfachclient = { clientId: row.clientId, clientSecret: geheimnis.clientSecret, tenant: row.tenant };
  const dieses = and(eq(mailAccounts.id, provider), eq(mailAccounts.connectedAt, row.connectedAt!));
  const neu = await erneuereToken(provider, client, geheimnis.refreshToken).catch(async (error: unknown) => {
    if (!(error instanceof ZugriffEntzogen)) throw error;
    await withActor(SYSTEM, (tx) => tx.update(mailAccounts).set({ revokedAt: now }).where(dieses));
    throw entzogen(row);
  });
  // Microsoft liefert jedes Mal einen neuen Refresh-Token, der alte gilt weiter; einmal am Tag gespeichert läuft keiner ab
  if (neu.refresh_token && now.getTime() - Date.parse(geheimnis.tokenAm ?? "1970-01-01") > EIN_TAG_MS) {
    const ciphertext = versiegeln({ ...geheimnis, refreshToken: neu.refresh_token, tokenAm: now.toISOString() });
    await withActor(SYSTEM, (tx) => tx.update(mailAccounts).set({ ciphertext }).where(dieses));
  }
  zwischenspeicher.set(provider, { fuer, token: neu.access_token, bis: now.getTime() + (neu.expires_in - 60) * 1000 });
  return neu.access_token;
}
const SYSTEM = "system:mail";
