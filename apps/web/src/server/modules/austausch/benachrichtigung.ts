import { and, eq, exists, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Seite } from "../../../openbuch/austausch/begriffe.ts";
import { db, schema } from "../../db/index.ts";
import { openbuchAustauschMails as mails } from "../../db/openbuch/austausch.ts";
import { openbuchRechte } from "../../db/openbuch/rechte.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";

/*
 * E-Mail, wenn auf der anderen Seite etwas Neues liegt, höchstens eine je Stunde und Person. Kommt in dieser Stunde mehr
 * dazu, merkt sich `ausstehend` das, und die nächste Runde des Zeitplans holt es nach. Im SSO-Modus gibt es keine: Die
 * gespeicherten Adressen folgen dort dem Anmeldedienst nicht.
 */

const ABSTAND = sql`interval '1 hour'`;

/** Zugänge einer Seite, die sich anmelden und den Austausch öffnen können */
function personenDer(seite: Seite) {
  const { user } = schema;
  const rolle =
    seite === "kanzlei"
      ? eq(user.role, "steuerberatung")
      : or(
          eq(user.role, "inhaber"),
          and(
            eq(user.role, "mitarbeiter"),
            exists(
              db
                .select({ eins: sql`1` })
                .from(openbuchRechte)
                .where(and(eq(openbuchRechte.userId, user.id), eq(openbuchRechte.bereich, "austausch"))),
            ),
          ),
        );
  return and(rolle, isNull(user.lockedAt));
}

/** Ob es E-Mails zu Neuem überhaupt gibt; sonst zeigt die Seite keinen Schalter */
export const mailsMoeglich = async (): Promise<boolean> => !ssoOnly() && (await loadMailSettings()) !== null;

/** Merkt der anderen Seite etwas Neues vor und schickt, was gerade geht; hält die Anfrage nicht auf */
export function meldeNeues(seite: Seite): void {
  void merkeVor(seite)
    .then(() => versendeAusstehende())
    .catch((error: unknown) => logFailure("E-Mail zum Austausch", errorCause(error)));
}

export async function merkeVor(seite: Seite): Promise<void> {
  const personen = await db.select({ id: schema.user.id }).from(schema.user).where(personenDer(seite));
  if (personen.length === 0) return;
  await db
    .insert(mails)
    .values(personen.map(({ id }) => ({ id, ausstehend: true })))
    .onConflictDoUpdate({ target: mails.id, set: { ausstehend: true } });
}

/** Verschickt vorgemerkte E-Mails, deren letzte über eine Stunde her ist; das Update lässt je Person nur einen Lauf zu */
export async function versendeAusstehende(): Promise<{ gesendet: number; fehler: string[] }> {
  if (!(await loadMailSettings())) return { gesendet: 0, fehler: [] };
  const faellig = await db
    .update(mails)
    .set({ ausstehend: false, zuletztAt: sql`now()` })
    .where(and(mails.an, mails.ausstehend, or(isNull(mails.zuletztAt), lt(mails.zuletztAt, sql`now() - ${ABSTAND}`))))
    .returning({ id: mails.id });
  if (faellig.length === 0) return { gesendet: 0, fehler: [] };
  // Wer seit dem Vormerken gesperrt ist oder das Recht verloren hat, bekommt nichts mehr
  const empfaenger = await db
    .select({ id: schema.user.id, email: schema.user.email, name: schema.user.name, role: schema.user.role })
    .from(schema.user)
    .where(
      and(
        inArray(
          schema.user.id,
          faellig.map(({ id }) => id),
        ),
        or(personenDer("firma"), personenDer("kanzlei")),
      ),
    );
  const fehler: string[] = [];
  for (const { id, email, role } of empfaenger) {
    const ergebnis = await send(MAIL_ACTOR, { kind: "austausch", to: email, ...nachricht(role === "steuerberatung" ? "kanzlei" : "firma") });
    if (ergebnis.ok) continue;
    fehler.push(ergebnis.error ?? "E-Mail nicht gesendet.");
    await db.update(mails).set({ ausstehend: true }).where(eq(mails.id, id));
  }
  return { gesendet: empfaenger.length - fehler.length, fehler };
}

function nachricht(seite: Seite) {
  const wer = seite === "kanzlei" ? "deinem Mandanten" : "deiner Steuerberatung";
  const adresse = `${baseUrl()}/austausch`;
  const text = [
    "Hallo,",
    `in OpenBuch liegt etwas Neues von ${wer}: eine Frage, eine Antwort oder eine Datei.`,
    adresse,
    "Du bekommst höchstens eine solche E-Mail in der Stunde. Unter der Adresse oben kannst du sie abschalten.",
  ];
  return {
    subject: `OpenBuch: Neues von ${wer}`,
    text: text.join("\n\n"),
    html: text.map((absatz) => `<p>${absatz === adresse ? `<a href="${escapeHtml(adresse)}">${escapeHtml(adresse)}</a>` : escapeHtml(absatz)}</p>`).join(""),
  };
}

export async function mailsAn(userId: string): Promise<boolean> {
  const [row] = await db.select({ an: mails.an }).from(mails).where(eq(mails.id, userId));
  return row?.an ?? true;
}

export async function setzeMails(userId: string, an: boolean): Promise<void> {
  await db
    .insert(mails)
    .values({ id: userId, an })
    .onConflictDoUpdate({ target: mails.id, set: { an, ...(an ? {} : { ausstehend: false }) } });
}
