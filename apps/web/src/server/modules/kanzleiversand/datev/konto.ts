import { eq } from "drizzle-orm";
import { type Anmeldeclient, type Anmeldedienst, type Anmeldung, erneuereToken, ZugriffEntzogen } from "../../../anbieter-anmeldung.ts";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../../crypto.ts";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { type DatevDienst, type DatevUmgebung, datevVerbindungen } from "../../../db/openbuch/datev-verbindung.ts";
import { UserError } from "../../../errors.ts";
import { sendeStill } from "./protokoll.ts";
import { adressen } from "./umgebung.ts";

/* Verbindung zu DATEV, je Umgebung eine, mit ihrem Zugriffstoken */

export class DatevError extends UserError {}
/** Ohne gültige Anmeldung: Was läuft, wartet auf die nächste */
export class NichtVerbunden extends DatevError {}

export const ABGELAUFEN =
  "Die Anmeldung bei DATEV ist abgelaufen oder wurde dort beendet. Verbinde OpenBuch neu, dann geht weiter, was noch keine drei Tage wartet.";

export interface Tokens {
  /** Gilt für genau eine Erneuerung; DATEV beendet die Anmeldung, wenn er ein zweites Mal kommt */
  refreshToken: string;
  zugriff: { token: string; bis: string };
}

export type OffeneAnmeldung = Anmeldung & { clientId: string; clientSecret: string; nonce: string; mandant: string; dienst: DatevDienst };

export interface Zugangsgeheimnis {
  clientSecret: string;
  tokens?: Tokens;
  /** Laufende Anmeldung mit ihrem Client; bis sie gelingt, gilt die bisherige */
  anmeldung?: OffeneAnmeldung;
}

export type Verbindung = typeof datevVerbindungen.$inferSelect;

export const SYSTEM = "system:datev";

export const versiegeln = (geheimnis: Zugangsgeheimnis) => encrypt(Buffer.from(JSON.stringify(geheimnis)));
export function geheimnisVon(row: Pick<Verbindung, "ciphertext">): Zugangsgeheimnis | null {
  const text = gespeicherterZugang(row.ciphertext);
  return text === null ? null : (JSON.parse(text) as Zugangsgeheimnis);
}

export async function verbindung(umgebung: DatevUmgebung, q: typeof db | Tx = db): Promise<Verbindung | undefined> {
  const [row] = await q.select().from(datevVerbindungen).where(eq(datevVerbindungen.id, umgebung));
  return row;
}

/** Gesperrt bis zum Ende der Transaktion: Erneuern, Trennen und neue Übertragungen gehen nacheinander */
export async function verbindungGesperrt(umgebung: DatevUmgebung, tx: Tx): Promise<Verbindung | undefined> {
  const [row] = await tx.select().from(datevVerbindungen).where(eq(datevVerbindungen.id, umgebung)).for("update");
  return row;
}

const RECHTE: Record<DatevDienst, readonly string[]> = {
  belege: ["accounting:clients:read", "accounting:documents"],
  buchungen: ["accounting:clients:read", "accounting:documents", "datev:accounting:clients", "datev:accounting:extf-files-import"],
};

/** Fragt nur nach den Rechten für den gewählten Dienst und nur für diesen einen Mandanten; so gilt die Anmeldung zwei Jahre statt elf Stunden */
export const anmeldedienst = (umgebung: DatevUmgebung, { mandant, dienst, nonce }: { mandant: string; dienst: DatevDienst; nonce: string }): Anmeldedienst => ({
  name: "DATEV",
  anmeldung: adressen(umgebung).anmeldung,
  token: adressen(umgebung).token,
  pkce: true,
  basic: true,
  senden: sendeStill(umgebung),
  parameter: {
    scope: ["openid", "profile", ...RECHTE[dienst], "offline_access", `datev:iam:client:${mandant}`].join(" "),
    nonce,
    enableWindowsSso: "true",
  },
  worum: { was: "OpenBuch", recht: "der Zugriff" },
  fehler: (text) => new DatevError(text),
});

const MINUTE_MS = 60_000;

/** Zwei Jahre ab der letzten Erneuerung (Anforderungen von DATEV an Schnittstellen, „long-term refresh token“) */
export function gueltigBis(now: Date): Date {
  const bis = new Date(now);
  bis.setUTCMonth(bis.getUTCMonth() + 24);
  return bis;
}

export const alsTokens = (access: string, sekunden: number, refreshToken: string, now: Date): Tokens => ({
  refreshToken,
  zugriff: { token: access, bis: new Date(now.getTime() + sekunden * 1000 - MINUTE_MS).toISOString() },
});

/**
 * Zugriffstoken; `abgelehnt` nimmt DATEV nicht mehr an. Erneuert unter der Sperre der Zeile: Zwei Läufe, die gleichzeitig ein neues
 * brauchen, schicken den Refresh-Token so nur einmal, und der zweite nimmt, was der erste bekommen hat.
 */
export async function zugriffstoken(umgebung: DatevUmgebung, abgelehnt?: string, now = new Date()): Promise<string> {
  const token = await withActor(SYSTEM, async (tx) => {
    const row = await verbindungGesperrt(umgebung, tx);
    if (!row?.mandant || row.entzogenAm) return null;
    const geheimnis = geheimnisVon(row);
    if (!geheimnis?.tokens) throw new DatevError(ZUGANG_UNLESBAR);
    const { refreshToken, zugriff } = geheimnis.tokens;
    if (zugriff.token !== abgelehnt && Date.parse(zugriff.bis) > now.getTime()) return zugriff.token;
    const client: Anmeldeclient = { clientId: row.clientId, clientSecret: geheimnis.clientSecret, tenant: "" };
    const dienst = anmeldedienst(umgebung, { mandant: row.mandant, dienst: row.dienst, nonce: "" });
    const neu = await erneuereToken(dienst, client, refreshToken).catch((error: unknown) => {
      if (error instanceof ZugriffEntzogen) return null;
      throw error;
    });
    const tokens = neu && alsTokens(neu.access_token, neu.expires_in, neu.refresh_token ?? refreshToken, now);
    await tx
      .update(datevVerbindungen)
      .set(tokens ? { ciphertext: versiegeln({ ...geheimnis, tokens }), gueltigBis: gueltigBis(now) } : { entzogenAm: now })
      .where(eq(datevVerbindungen.id, umgebung));
    return tokens?.zugriff.token ?? null;
  });
  if (token === null) throw new NichtVerbunden(ABGELAUFEN);
  return token;
}

/** DATEV lehnt auch ein frisches Token ab: Ohne neue Anmeldung geht nichts mehr */
export const alsEntzogen = (umgebung: DatevUmgebung, now = new Date()) =>
  withActor(SYSTEM, async (tx) => {
    if ((await verbindungGesperrt(umgebung, tx))?.mandant)
      await tx.update(datevVerbindungen).set({ entzogenAm: now }).where(eq(datevVerbindungen.id, umgebung));
  });
