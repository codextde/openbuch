import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { mailAccounts } from "../../../db/openbuch/mail.ts";
import { env } from "../../../env.ts";
import { MailError } from "../errors.ts";
import { adressProblem, anmeldeadresse, anmeldefehler, type Postfachanbieter, tauscheCode, widerrufe } from "./postfach-anbieter.ts";
import { geheimnisVon, type Kontozeile, loesePostfach, nachDemLoesen, type Postfachgeheimnis, versiegeln } from "./postfach-konto.ts";

/* „Mit Google verbinden“ und „Mit Microsoft verbinden“ (Einstellungen › E-Mail): Client eintragen, anmelden, Rückleitung */

const ANMELDUNG_MS = 15 * 60_000;
const ABGELAUFEN = "Die Anmeldung ist abgelaufen oder wurde schon verwendet. Bitte noch einmal verbinden.";

export const postfachRueckadresse = () => `${env().BETTER_AUTH_URL.replace(/\/$/, "")}/api/mail/callback`;

export const postfachClientSchema = z.object({
  provider: z.enum(["google", "microsoft"]),
  clientId: z.string().trim().min(1, "Client-ID fehlt").max(200),
  /** leer: den gespeicherten behalten */
  clientSecret: z.string().trim().max(500).default(""),
  tenant: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9.-]*$/, "Verzeichnis-ID (GUID) oder Domäne, z. B. firma.onmicrosoft.com")
    .default(""),
});

/** Client speichern und die Adresse der Anmeldung liefern; eine bestehende Verbindung bleibt, bis die neue steht */
export async function startePostfach(actor: string, input: z.input<typeof postfachClientSchema>, now = new Date()): Promise<{ url: string }> {
  if (env().HABEN_MAIL_FROM) throw new MailError("Der E-Mail-Zugang steht in der Konfiguration der Instanz.");
  const { provider, clientId, clientSecret, tenant } = postfachClientSchema.parse(input);
  const redirectUrl = postfachRueckadresse();
  const problem = adressProblem(provider, redirectUrl);
  if (problem) throw new MailError(problem);
  const state = randomBytes(32).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  const client = await withActor(actor, async (tx) => {
    const [row] = await tx.select().from(mailAccounts).where(eq(mailAccounts.id, provider)).for("update");
    const alt = row ? geheimnisVon(row) : null;
    const derselbe = row?.clientId === clientId && row.tenant === tenant;
    if (row?.address && !derselbe) throw new MailError(`Trenne zuerst die Verbindung zu ${row.address}, dann trägst du einen anderen Client ein.`);
    const secret = clientSecret || (derselbe ? alt?.clientSecret : "");
    if (!secret) throw new MailError("Der Clientschlüssel fehlt.");
    const anmeldung = { state, verifier, actor, bis: new Date(now.getTime() + ANMELDUNG_MS).toISOString() };
    const werte = { clientId, tenant, ciphertext: versiegeln({ ...(derselbe ? alt : {}), clientSecret: secret, anmeldung }), lastError: null, updatedAt: now };
    await tx
      .insert(mailAccounts)
      .values({ id: provider, ...werte })
      .onConflictDoUpdate({ target: mailAccounts.id, set: werte });
    return { clientId, clientSecret: secret, tenant };
  });
  return { url: anmeldeadresse(provider, client, { state, verifier, redirectUrl }) };
}

/** Die Anmeldung zum `state`, vor dem Tausch des Codes verbraucht: Eine zweite Rückleitung tauscht nichts */
const beanspruche = (actor: string, state: string, now: Date) =>
  withActor(actor, async (tx) => {
    for (const row of await tx.select().from(mailAccounts).for("update")) {
      const { anmeldung, ...geheimnis } = geheimnisVon(row) ?? ({} as Partial<Postfachgeheimnis>);
      if (anmeldung?.state !== state || anmeldung.actor !== actor || new Date(anmeldung.bis) < now) continue;
      const rest: Postfachgeheimnis = { ...geheimnis, clientSecret: geheimnis.clientSecret ?? "" };
      await tx
        .update(mailAccounts)
        .set({ ciphertext: versiegeln(rest) })
        .where(eq(mailAccounts.id, row.id));
      return { row, geheimnis: rest, verifier: anmeldung.verifier };
    }
    return null;
  });

type Konto = Pick<Awaited<ReturnType<typeof tauscheCode>>, "address" | "accountId">;

/** Ab jetzt sendet OpenBuch über das Postfach; Absendername, Erinnerungen und Vorlagen aus einem früheren Zugang bleiben */
async function verbinde(tx: Tx, row: Kontozeile, geheimnis: Postfachgeheimnis, { address, accountId }: Konto, now: Date) {
  const [vorher] = await tx.select().from(mailAccounts).where(eq(mailAccounts.id, row.id)).for("update");
  // Höchstens eines ist verbunden: War es nicht dieses, dann das andere
  const weg = vorher?.address ? null : await loesePostfach(tx);
  const m = schema.mailSettings;
  await tx
    .update(mailAccounts)
    .set({
      ...{ address, accountId },
      fromAddress: vorher?.address === address ? vorher.fromAddress : address,
      ...{ connectedAt: now, revokedAt: null, updatedAt: now, ciphertext: versiegeln(geheimnis) },
    })
    .where(eq(mailAccounts.id, row.id));
  const ohneZugang = {
    ...{
      transport: "instance" as const,
      host: null,
      port: null,
      secure: null,
      username: null,
      ciphertext: null,
      fromAddress: "",
      sentFolder: "",
      imapHost: "",
      // Der Zugriff erlaubt nur das Senden: Im Posteingang nach Zustellberichten sehen geht damit nicht
      bounceCheck: false,
    },
    ...{ graphTenantId: null, graphClientId: null, graphAuth: null, graphThumbprint: null, graphMailbox: null, updatedAt: now },
  };
  const [bisher] = await tx.select({ reminderTo: m.reminderTo }).from(m).where(eq(m.id, 1)).for("update");
  if (bisher)
    await tx
      .update(m)
      .set({ ...ohneZugang, reminderTo: bisher.reminderTo || address })
      .where(eq(m.id, 1));
  else await tx.insert(m).values({ id: 1, ...ohneZugang, reminderTo: address });
  return weg;
}

export interface Rueckleitung {
  state: string;
  code: string;
  error: string;
  beschreibung: string;
}

/** Läuft über den bisherigen Versandweg, bevor ein anderes Konto ihn ersetzt (warneVorPostwechsel im Modul konto) */
type VorWechsel = (address: string) => Promise<void>;

/** Woran es scheitert, steht danach an der Karte; geworfen wird nur, wenn die Rückleitung zu keiner Anmeldung gehört */
export async function beendePostfach(actor: string, rueckleitung: Rueckleitung, now = new Date(), vorWechsel?: VorWechsel): Promise<void> {
  const offen = rueckleitung.state ? await beanspruche(actor, rueckleitung.state, now) : null;
  if (!offen) throw new MailError(ABGELAUFEN);
  await abschliessen(actor, rueckleitung, offen, now, vorWechsel).catch(async (error: unknown) => {
    if (!(error instanceof MailError)) throw error;
    await withActor(actor, (tx) => tx.update(mailAccounts).set({ lastError: error.message }).where(eq(mailAccounts.id, offen.row.id)));
  });
}

type Offen = NonNullable<Awaited<ReturnType<typeof beanspruche>>>;

async function abschliessen(
  actor: string,
  { code, error, beschreibung }: Rueckleitung,
  { row, geheimnis, verifier }: Offen,
  now: Date,
  vorWechsel: VorWechsel | undefined,
) {
  if (error || !code) throw anmeldefehler(row.id, { error, error_description: beschreibung });
  const client = { clientId: row.clientId, clientSecret: geheimnis.clientSecret, tenant: row.tenant };
  const { refreshToken, ...konto } = await tauscheCode(row.id, client, { code, verifier, redirectUrl: postfachRueckadresse() });
  // Dieselbe Adresse kann zu einem anderen Konto gehören, etwa nach einem Umzug in ein anderes Verzeichnis
  const dasselbe = row.accountId === konto.accountId && row.address === konto.address;
  if (!dasselbe) await vorWechsel?.(konto.address);
  const weg = await withActor(actor, (tx) => verbinde(tx, row, { ...geheimnis, refreshToken, tokenAm: now.toISOString() }, konto, now));
  await nachDemLoesen(weg);
  // Beim selben Konto gilt die Freigabe weiter, beim anderen endet sie auch dort
  if (row.accountId && row.accountId !== konto.accountId && geheimnis.refreshToken) await widerrufe(row.id, geheimnis.refreshToken);
}

/** Für die Karte: der eingetragene Client je Anbieter und die Adresse, die dort als Weiterleitung einzutragen ist */
export async function postfachStand() {
  const rows = await db.select().from(mailAccounts);
  const redirectUrl = postfachRueckadresse();
  const fuer = (provider: Postfachanbieter) => {
    const row = rows.find((r) => r.id === provider);
    return {
      ...{ clientId: row?.clientId ?? "", tenant: row?.tenant ?? "", hatSchluessel: Boolean(row) },
      ...{ letzterFehler: row?.lastError ?? null, adressProblem: adressProblem(provider, redirectUrl) },
    };
  };
  return { redirectUrl, google: fuer("google"), microsoft: fuer("microsoft") };
}
