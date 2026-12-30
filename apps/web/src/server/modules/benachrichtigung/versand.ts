import { berlinDateHour } from "@haben/core";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { inRuhezeit } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, schema } from "../../db/index.ts";
import { benachrichtigungen as b, benachrichtigungWahl as w } from "../../db/openbuch/benachrichtigung.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";
import { personZu } from "./personen.ts";
import { ladeWahl } from "./wahl.ts";

/*
 * Versand der vorgemerkten Benachrichtigungen, jede Minute (scheduler.ts). E-Mails sammelt OpenBuch: höchstens eine in 15
 * Minuten oder eine am Tag, je nach Wahl, und keine in der Ruhezeit; dann wartet alles bis zu ihrem Ende. Im SSO-Modus gibt
 * es keine E-Mails, die gespeicherten Adressen folgen dort dem Anmeldedienst nicht (wie beim Austausch mit der
 * Steuerberatung).
 */

const ABSTAND = sql`interval '15 minutes'`;
/** So lange bleibt eine Benachrichtigung stehen */
const AUFBEWAHRUNG = sql`interval '90 days'`;

type Offen = Pick<typeof b.$inferSelect, "id" | "titel" | "text" | "pfad">;

export interface Lauf {
  mails: number;
  fehler: string[];
}

/** Personen mit offenen E-Mails, die gerade eine bekommen dürfen */
async function faelligePersonen(jetzt: Date): Promise<string[]> {
  const personen = await db.selectDistinct({ id: b.userId }).from(b).where(and(b.mailOffen));
  const faellig: string[] = [];
  const { date, hour } = berlinDateHour(jetzt);
  for (const { id } of personen) {
    const wahl = await ladeWahl(id);
    if (inRuhezeit(hour, wahl.ruheVon, wahl.ruheBis)) continue;
    const heuteSchon = wahl.mailZuletztAt !== null && berlinDateHour(wahl.mailZuletztAt).date === date;
    if (wahl.mailTakt === "taeglich" && (hour < wahl.mailStunde || heuteSchon)) continue;
    faellig.push(id);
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

async function anPerson(userId: string): Promise<string | null> {
  const person = await personZu(userId);
  const [konto] = await db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId));
  const offen = await db
    .update(b)
    .set({ mailOffen: false })
    .where(and(eq(b.userId, userId), b.mailOffen))
    .returning({ id: b.id, titel: b.titel, text: b.text, pfad: b.pfad, erstelltAt: b.erstelltAt });
  const erlaubt = offen.filter(({ pfad }) => person?.oeffnet(pfad));
  if (!konto || erlaubt.length === 0) return null;
  const zeilen = erlaubt.toSorted((x, y) => x.erstelltAt.getTime() - y.erstelltAt.getTime());
  const { ok, unresolved, error } = await send(MAIL_ACTOR, { kind: "benachrichtigung", to: konto.email, ...nachricht(zeilen) }).catch((cause: unknown) => {
    logFailure("Benachrichtigung per E-Mail", errorCause(cause));
    return { ok: false, unresolved: undefined, error: "Die Ursache steht im Server-Log." };
  });
  if (ok || unresolved) return null;
  await db
    .update(b)
    .set({ mailOffen: true })
    .where(
      inArray(
        b.id,
        erlaubt.map(({ id }) => id),
      ),
    );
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
  return { subject: zeilen.length === 1 ? zeilen[0]!.titel : `OpenBuch: ${zeilen.length} Neuigkeiten`, text, html };
}

export async function versendeMails(jetzt = new Date()): Promise<Lauf> {
  if (ssoOnly() || !(await loadMailSettings())) {
    await db.update(b).set({ mailOffen: false }).where(and(b.mailOffen));
    return { mails: 0, fehler: [] };
  }
  const lauf: Lauf = { mails: 0, fehler: [] };
  for (const id of await faelligePersonen(jetzt)) {
    if (!(await uebernehmen(id))) continue;
    const fehler = await anPerson(id);
    if (fehler) lauf.fehler.push(fehler);
    else lauf.mails += 1;
  }
  return lauf;
}

export async function raeumeAuf(): Promise<void> {
  await db.delete(b).where(lt(b.erstelltAt, sql`now() - ${AUFBEWAHRUNG}`));
}
