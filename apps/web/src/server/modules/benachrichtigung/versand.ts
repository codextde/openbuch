import { berlinDateHour } from "@haben/core";
import { and, eq, inArray, isNull, lt, not, or, type SQL, sql } from "drizzle-orm";
import { inRuhezeit } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, schema } from "../../db/index.ts";
import { benachrichtigungen as b, benachrichtigungWahl as w, pushAbos } from "../../db/openbuch/benachrichtigung.ts";
import { aktuelleFirma, mehrereFirmen, mitFirmenname } from "../../firmen/kontext.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";
import { personZu } from "./personen.ts";
import { mitSitzung } from "./push-geraete.ts";
import { nurSichtbare } from "./sicht.ts";
import { type GespeicherteWahl, ladeWahl } from "./wahl.ts";

/*
 * Versand der vorgemerkten Benachrichtigungen, jede Minute (scheduler.ts). E-Mails sammelt OpenBuch: höchstens eine in 15
 * Minuten oder eine am Tag, je nach Wahl, und keine in der Ruhezeit; dann wartet alles bis zu ihrem Ende. Im SSO-Modus gibt
 * es keine E-Mails, die gespeicherten Adressen folgen dort dem Anmeldedienst nicht (wie beim Austausch mit der
 * Steuerberatung). Scheitert der Versand, wartet der nächste Versuch immer länger, höchstens einen Tag; an eine Adresse, die der
 * Mailserver ablehnt, geht nichts mehr, bis sie sich ändert oder die Person ihre Wahl neu speichert.
 */

const ABSTAND_MS = 15 * 60_000;
const ABSTAND = sql`interval '15 minutes'`;
const PAUSE_HOECHSTENS_MS = 24 * 60 * 60_000;
/** Was so lange nicht hinausging, kommt nicht mehr per E-Mail */
const MAIL_HOECHSTENS = sql`interval '7 days'`;
/** So lange bleibt eine Benachrichtigung stehen */
const AUFBEWAHRUNG = sql`interval '90 days'`;

type Offen = Pick<typeof b.$inferSelect, "id" | "titel" | "text" | "pfad">;

export interface Lauf {
  mails: number;
  fehler: string[];
}

/** Ob eine Person jetzt eine E-Mail bekommen darf. Liegt ihre Stunde in der Ruhezeit, kommt die tägliche an deren Ende */
function istFaellig({ mailTakt, mailStunde, mailZuletztAt, mailVersuche, mailNaechsterAt, ruheVon, ruheBis }: GespeicherteWahl, jetzt: Date): boolean {
  const { date, hour } = berlinDateHour(jetzt);
  if (inRuhezeit(hour, ruheVon, ruheBis) || (mailNaechsterAt !== null && mailNaechsterAt > jetzt)) return false;
  // Ein gescheiterter Versuch zählt nicht als die E-Mail des Tages
  if (mailTakt === "sofort" || mailVersuche > 0) return true;
  const stunde = inRuhezeit(mailStunde, ruheVon, ruheBis) ? ruheBis! : mailStunde;
  const heuteSchon = mailZuletztAt !== null && berlinDateHour(mailZuletztAt).date === date;
  return hour >= stunde && !heuteSchon;
}

/** Was sich nicht per E-Mail zustellen lässt, steht stattdessen unter der Glocke, auch wenn die Person dort nichts davon wollte */
const stattMail = (bedingung: SQL) => db.update(b).set({ mailOffen: false, inApp: true }).where(bedingung);

/** Personen mit offenen E-Mails, die gerade eine bekommen dürfen */
async function faelligePersonen(jetzt: Date): Promise<string[]> {
  await stattMail(sql`${b.mailOffen} and ${b.erstelltAt} < now() - ${MAIL_HOECHSTENS}`);
  const personen = await db
    .selectDistinct({ id: b.userId, email: schema.user.email })
    .from(b)
    .innerJoin(schema.user, eq(schema.user.id, b.userId))
    .where(and(b.mailOffen));
  const faellig: string[] = [];
  for (const { id, email } of personen) {
    const wahl = await ladeWahl(id);
    if (wahl.mailAbgelehnt === email) await stattMail(sql`${b.mailOffen} and ${b.userId} = ${id}`);
    else if (istFaellig(wahl, jetzt)) faellig.push(id);
  }
  return faellig;
}

/** Trägt den Versand ein, bevor er beginnt; bei „sofort“ nimmt das Update nur einen Lauf je Viertelstunde an */
async function uebernehmen(userId: string): Promise<boolean> {
  await db.insert(w).values({ id: userId }).onConflictDoNothing();
  const [zeile] = await db
    .update(w)
    .set({ mailZuletztAt: sql`now()` })
    .where(and(eq(w.id, userId), or(isNull(w.mailZuletztAt), lt(w.mailZuletztAt, sql`now() - ${ABSTAND}`))))
    .returning({ id: w.id });
  return zeile !== undefined;
}

/** Hält fest, wie der Versand ausging; `abgelehnt` ist die Adresse, die der Mailserver nicht annimmt */
async function vermerke(userId: string, jetzt: Date, fehler: { abgelehnt: string | null } | null): Promise<void> {
  const versuche = fehler && !fehler.abgelehnt ? Math.min((await ladeWahl(userId)).mailVersuche + 1, 20) : 0;
  const pause = Math.min(ABSTAND_MS * 2 ** (versuche - 1), PAUSE_HOECHSTENS_MS);
  await db
    .update(w)
    .set({ mailVersuche: versuche, mailNaechsterAt: versuche > 0 ? new Date(jetzt.getTime() + pause) : null, mailAbgelehnt: fehler?.abgelehnt ?? null })
    .where(eq(w.id, userId));
}

async function anPerson(userId: string, jetzt: Date): Promise<string | null> {
  const person = await personZu(userId);
  const [konto] = await db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId));
  const offen = await db
    .update(b)
    .set({ mailOffen: false })
    .where(and(eq(b.userId, userId), b.mailOffen))
    .returning({ id: b.id, titel: b.titel, text: b.text, pfad: b.pfad, erstelltAt: b.erstelltAt });
  const erlaubt = person ? await nurSichtbare(person, offen) : [];
  if (!konto || erlaubt.length === 0) return null;
  const zeilen = erlaubt.toSorted((x, y) => x.erstelltAt.getTime() - y.erstelltAt.getTime());
  const { ok, unresolved, abgelehnt, error } = await send(MAIL_ACTOR, { kind: "benachrichtigung", to: konto.email, ...nachricht(zeilen) }).catch(
    (cause: unknown) => {
      logFailure("Benachrichtigung per E-Mail", errorCause(cause));
      return { ok: false, unresolved: undefined, abgelehnt: undefined, error: "Die Ursache steht im Server-Log." };
    },
  );
  const angekommen = ok || unresolved === true;
  await vermerke(userId, jetzt, angekommen ? null : { abgelehnt: abgelehnt ? konto.email : null });
  if (angekommen) return null;
  const gescheitert = inArray(
    b.id,
    erlaubt.map(({ id }) => id),
  );
  if (abgelehnt) {
    await stattMail(gescheitert);
    return `Benachrichtigung per E-Mail an ${konto.email} abgelehnt, weitere gehen dorthin nicht mehr: ${error}`;
  }
  await db.update(b).set({ mailOffen: true }).where(gescheitert);
  return `Benachrichtigung per E-Mail: ${error}`;
}

function nachricht(zeilen: readonly Offen[]) {
  const wahl = `${baseUrl()}/benachrichtigungen#wahl`;
  const schluss = "Was du so erfährst, wählst du hier:";
  const text = [
    ...zeilen.map(({ titel, text: detail, pfad }) => [titel, detail, `${baseUrl()}${pfad}`].filter(Boolean).join("\n")),
    `${schluss}\n${wahl}`,
  ].join("\n\n");
  const link = (href: string, inhalt: string) => `<a href="${escapeHtml(href)}">${escapeHtml(inhalt)}</a>`;
  const html = [
    ...zeilen.map(
      ({ titel, text: detail, pfad }) => `<p>${link(baseUrl() + pfad, titel)}${detail ? `<br>${escapeHtml(detail).replaceAll("\n", "<br>")}` : ""}</p>`,
    ),
    `<p><small>${escapeHtml(schluss)} ${link(wahl, "Benachrichtigungen")}</small></p>`,
  ].join("\n");
  const subject =
    zeilen.length === 1 ? mitFirmenname(zeilen[0]!.titel) : `${mehrereFirmen() ? aktuelleFirma().name : "OpenBuch"}: ${zeilen.length} Neuigkeiten`;
  return { subject, text, html };
}

export async function versendeMails(jetzt = new Date()): Promise<Lauf> {
  if (ssoOnly() || !(await loadMailSettings())) {
    await db.update(b).set({ mailOffen: false }).where(and(b.mailOffen));
    return { mails: 0, fehler: [] };
  }
  const lauf: Lauf = { mails: 0, fehler: [] };
  for (const id of await faelligePersonen(jetzt)) {
    if (!(await uebernehmen(id))) continue;
    const fehler = await anPerson(id, jetzt);
    if (fehler) lauf.fehler.push(fehler);
    else lauf.mails += 1;
  }
  return lauf;
}

export async function raeumeAuf(): Promise<void> {
  await db.delete(pushAbos).where(not(await mitSitzung()));
  await db.delete(b).where(lt(b.erstelltAt, sql`now() - ${AUFBEWAHRUNG}`));
}
