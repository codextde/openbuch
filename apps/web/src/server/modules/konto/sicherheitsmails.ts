import { and, asc, desc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { formatDateTime } from "../../../lib/format.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openbuchSicherheitsmails as mails, openbuchSicherheitStand as stand, openbuchZweitadressen as zweitadressen } from "../../db/openbuch/konto.ts";
import { openbuchAnmeldungen } from "../../db/openbuch/protokoll.ts";
import { inZentrale, istZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { errorCause, loadMailSettings, logFailure } from "../mail/index.ts";
import { postMoeglich, schicke, schickeZumKonto, seite } from "./post.ts";

/*
 * Sicherheitshinweise per E-Mail: Anmeldung mit einem neuen Gerät, geänderte Zugangsdaten, neue Bankverbindung auf Rechnungen,
 * neues API-Token, Bankzugang, Freigabe von Zahlungen und der E-Mail-Zugang selbst. Sie entstehen jede Minute aus dem Änderungsprotokoll; so fehlt keiner, egal welcher Weg etwas geändert
 * hat. Ohne Versandweg warten sie, bis es einen gibt, und stehen so lange in der App (offeneHinweise). Was die Person betrifft, geht an ihre Anmelde- und ihre zweite Adresse, was die Firma betrifft, an alle Inhaber.
 */

type Werte = Record<string, unknown>;
interface Eintrag {
  seq: number;
  at: Date;
  tabelle: string;
  aktion: string;
  alt: Werte | null;
  neu: Werte | null;
}

/** An wen, was. `auch` sind Adressen, die das Konto gerade verloren hat */
interface Hinweis {
  an: "inhaber" | { konto: string; auch?: string[] };
  betreff: string;
  satz: string;
}

const KONTO = ["user", "user_logins", "password_changes", "passkey", "openbuch_zweitadressen", "openbuch_vertraute_browser", "openbuch_app_geraete"];
const FIRMA = ["bankverbindungen", "company", "token_events", "openbuch_sicherheitsmeldungen", "openbuch_mail_accounts", "mail_settings"];
/** Mit mehreren Firmen stehen die Zugänge in der Zentrale; in den Firmen sind sie nur eingetragen */
const tabellen = () => (mehrereFirmen() ? (istZentrale() ? KONTO : FIRMA) : [...KONTO, ...FIRMA]);
const JE_LAUF = 500;
/** So lange wartet ein Hinweis auf einen Weg, der ihn zustellt */
const TAGE = 30;

const text = (wert: unknown): string => (typeof wert === "string" ? wert : "");
/** Nur die letzten vier Stellen: E-Mails liegen in fremden Postfächern */
const ibanEnde = (wert: unknown) => (text(wert) ? `Konto mit der IBAN-Endung ${text(wert).slice(-4)}` : "kein Konto");
const anders = ({ alt, neu }: Eintrag, feld: string) => (alt?.[feld] ?? null) !== (neu?.[feld] ?? null);

/** Gerät der Anmeldung, wenn sich die Person damit noch nie angemeldet hat; null bei der allerersten Anmeldung und ohne Angabe */
async function neuesGeraet(tx: Tx, id: number, userId: string): Promise<string | null> {
  const bisher = await tx
    .select({ id: openbuchAnmeldungen.id, geraet: openbuchAnmeldungen.geraet })
    .from(openbuchAnmeldungen)
    .where(and(eq(openbuchAnmeldungen.userId, userId), lte(openbuchAnmeldungen.id, id)));
  const geraet = bisher.find((eintrag) => eintrag.id === id)?.geraet;
  const frueher = bisher.filter((eintrag) => eintrag.id !== id);
  return geraet && frueher.length > 0 && !frueher.some((eintrag) => eintrag.geraet === geraet) ? geraet : null;
}

/** IBAN, die vor diesem Eintrag zuletzt in den Firmendaten stand; null, wenn es nie eine gab */
async function letzteFirmenIban(tx: Tx, seq: number): Promise<string | null> {
  const { auditLog } = schema;
  const iban = sql<string | null>`coalesce(nullif(${auditLog.newValue} ->> 'iban', ''), nullif(${auditLog.oldValue} ->> 'iban', ''))`;
  const [row] = await tx
    .select({ iban })
    .from(auditLog)
    .where(and(eq(auditLog.tableName, "company"), lt(auditLog.seq, seq), sql`${iban} is not null`))
    .orderBy(desc(auditLog.seq))
    .limit(1);
  return row?.iban ?? null;
}

function zumKonto(eintrag: Eintrag): Hinweis[] {
  const { alt, neu } = eintrag;
  if (eintrag.aktion !== "UPDATE") return [];
  const konto = text(neu?.id);
  const hinweise: Hinweis[] = [];
  if (anders(eintrag, "email"))
    hinweise.push({ an: { konto, auch: [text(alt?.email)] }, betreff: "Anmeldeadresse geändert", satz: `Du meldest dich jetzt mit ${text(neu?.email)} an.` });
  if (anders(eintrag, "two_factor_enabled")) {
    const ein = neu?.two_factor_enabled === true;
    hinweise.push({
      an: { konto },
      betreff: `Zweiter Faktor ${ein ? "eingeschaltet" : "ausgeschaltet"}`,
      satz: `Die Authenticator-App ist für deinen Zugang jetzt ${ein ? "eingeschaltet" : "ausgeschaltet"}.`,
    });
  }
  if (anders(eintrag, "password_login_disabled_at")) {
    const aus = Boolean(neu?.password_login_disabled_at);
    hinweise.push({
      an: { konto },
      betreff: `Anmeldung mit Passwort ${aus ? "abgeschaltet" : "wieder möglich"}`,
      satz: `Dein Zugang lässt sich ${aus ? "nur noch mit Passkey" : "wieder mit Passwort"} öffnen.`,
    });
  }
  return hinweise;
}

async function hinweise(tx: Tx, eintrag: Eintrag): Promise<Hinweis[]> {
  const { tabelle, aktion, alt, neu } = eintrag;
  const werte = neu ?? alt ?? {};
  const konto = text(werte.user_id);
  switch (tabelle) {
    case "user":
      return zumKonto(eintrag);
    case "user_logins": {
      const geraet = await neuesGeraet(tx, Number(werte.id), konto);
      return geraet ? [{ an: { konto }, betreff: "Anmeldung mit einem neuen Gerät", satz: `Jemand hat sich mit deinem Zugang angemeldet: ${geraet}.` }] : [];
    }
    case "password_changes":
      return [{ an: { konto }, betreff: "Passwort geändert", satz: "Dein Passwort wurde geändert." }];
    case "passkey": {
      const name = text(werte.name) ? ` „${text(werte.name)}“` : "";
      const wort = aktion === "DELETE" ? "entfernt" : "hinzugefügt";
      return [{ an: { konto }, betreff: `Passkey ${wort}`, satz: `Der Passkey${name} wurde ${wort}.` }];
    }
    case "openbuch_vertraute_browser":
      return aktion === "INSERT"
        ? [
            {
              an: { konto },
              betreff: "Browser als vertraut gemerkt",
              satz: `In diesem Browser entfällt der Code: ${text(werte.geraet) || "unbekanntes Gerät"}.`,
            },
          ]
        : [];
    case "openbuch_app_geraete":
      return aktion === "INSERT"
        ? [{ an: { konto }, betreff: "Handy verbunden", satz: `Mit der OpenBuch-App ist jetzt verbunden: ${text(werte.geraet)}.` }]
        : [];
    case "openbuch_zweitadressen":
      return [
        {
          an: { konto: text(werte.id), auch: [text(alt?.email)] },
          betreff: "Zweite Adresse geändert",
          satz: neu
            ? `Sicherheitshinweise und Links für ein neues Passwort gehen jetzt auch an ${text(neu.email)}.`
            : `Die zweite Adresse ${text(alt?.email)} ist entfernt.`,
        },
      ];
    case "bankverbindungen":
      if (aktion === "UPDATE" && !anders(eintrag, "iban") && !anders(eintrag, "kontoinhaber")) return [];
      return [
        bankverbindung(
          aktion === "DELETE" ? `Eine Bankverbindung wurde entfernt: ${ibanEnde(alt?.iban)}.` : `Neu auf Rechnungen wählbar: ${ibanEnde(neu?.iban)}.`,
        ),
      ];
    case "company": {
      if (aktion !== "UPDATE" || !anders(eintrag, "iban")) return [];
      // Nur die allererste IBAN der Firma ist keine Änderung; eine nach dem Leeren nennt die davor
      const bisher = text(alt?.iban) || (await letzteFirmenIban(tx, eintrag.seq));
      return bisher ? [bankverbindung(`Neue Rechnungen nennen jetzt ${ibanEnde(neu?.iban)}, bisher ${ibanEnde(bisher)}.`)] : [];
    }
    case "token_events":
      if (!["angelegt", "reaktiviert"].includes(text(werte.action))) return [];
      return [
        {
          an: "inhaber",
          betreff: "Neuer Zugang für ein Programm",
          satz: `${werte.kind === "api" ? "Ein API-Token" : "Ein Kalender-Abo"} wurde ${text(werte.action)}.`,
        },
      ];
    case "openbuch_mail_accounts":
      return anders(eintrag, "address") || anders(eintrag, "account_id")
        ? [
            versandweg(
              text(neu?.address)
                ? `E-Mails aus OpenBuch gehen jetzt über das Postfach ${text(neu?.address)} hinaus.`
                : `Das Postfach ${text(alt?.address)} ist getrennt.`,
            ),
          ]
        : absender(eintrag, "from_address");
    case "mail_settings":
      return zumVersand(eintrag);
    // Bankzugang und Freigabe von Zahlungen (bank/openbuch/sicherheitsmeldung.ts)
    case "openbuch_sicherheitsmeldungen":
      return [{ an: "inhaber", betreff: text(werte.titel), satz: text(werte.text) }];
    default:
      return [];
  }
}

const versandweg = (satz: string): Hinweis => ({ an: "inhaber", betreff: "E-Mail-Zugang geändert", satz });

function absender(eintrag: Eintrag, feld: "from_address" | "reply_to"): Hinweis[] {
  if (eintrag.aktion !== "UPDATE" || !anders(eintrag, feld) || (feld === "from_address" && !text(eintrag.neu?.[feld]))) return [];
  const wert = text(eintrag.neu?.[feld]);
  const satz =
    feld === "from_address"
      ? `E-Mails aus OpenBuch nennen jetzt ${wert} als Absender.`
      : wert
        ? `Antworten auf E-Mails aus OpenBuch gehen jetzt an ${wert}.`
        : "Antworten auf E-Mails aus OpenBuch gehen jetzt an die Absenderadresse.";
  return [{ an: "inhaber", betreff: feld === "from_address" ? "Absenderadresse geändert" : "Antwortadresse geändert", satz }];
}

/** Eigener Zugang über SMTP oder Microsoft 365. Beim Verbinden eines Postfachs steht hier „instance“, dann meldet es openbuch_mail_accounts */
function zumVersand(eintrag: Eintrag): Hinweis[] {
  const { aktion, alt, neu } = eintrag;
  const eigener = (zeile: Werte | null) =>
    zeile && text(zeile.transport) !== "instance" ? text(zeile.host) || text(zeile.graph_mailbox) || "Microsoft 365" : null;
  if (aktion === "DELETE") return eigener(alt) ? [versandweg(`Der Zugang über ${eigener(alt)} ist entfernt.`)] : [];
  const weg = eigener(neu);
  const gewechselt =
    weg !== null && ["transport", "host", "username", "graph_mailbox", "graph_tenant_id", "graph_client_id"].some((feld) => anders(eintrag, feld));
  const antworten = absender(eintrag, "reply_to");
  return gewechselt ? [versandweg(`E-Mails aus OpenBuch gehen jetzt über ${weg} hinaus.`), ...antworten] : [...absender(eintrag, "from_address"), ...antworten];
}

const bankverbindung = (satz: string): Hinweis => ({ an: "inhaber", betreff: "Bankverbindung geändert", satz });

const zweitadressenZu = (ids: string[]): Promise<string[]> =>
  inZentrale(async () => (await db.select({ email: zweitadressen.email }).from(zweitadressen).where(inArray(zweitadressen.id, ids))).map(({ email }) => email));

/** Anmelde- und zweite Adresse von Zugängen, die sich anmelden dürfen */
async function adressen(tx: Tx, an: Hinweis["an"]): Promise<string[]> {
  const { user } = schema;
  const rows = await tx
    .select({ id: user.id, email: user.email, zweite: zweitadressen.email })
    .from(user)
    .leftJoin(zweitadressen, eq(zweitadressen.id, user.id))
    .where(and(isNull(user.lockedAt), an === "inhaber" ? eq(user.role, "inhaber") : eq(user.id, an.konto)));
  const auch = an !== "inhaber" && rows.length > 0 ? (an.auch ?? []) : [];
  const zentral = mehrereFirmen() && !istZentrale() ? await zweitadressenZu(rows.map(({ id }) => id)) : [];
  return [...new Set([...rows.flatMap(({ email, zweite }) => [email, zweite ?? ""]), ...zentral, ...auch])].filter(Boolean);
}

const brieftext = ({ an, satz }: Hinweis, am: Date) =>
  [
    "Hallo,",
    `${satz} Zeitpunkt: ${formatDateTime(am)}.`,
    an === "inhaber"
      ? "Wart ihr das nicht, meldet euch an, prüft das Änderungsprotokoll und beendet fremde Sitzungen:"
      : "Warst du das nicht? Dann melde dich an, beende alle Sitzungen und setz ein neues Passwort:",
    seite(an === "inhaber" ? "/einstellungen/protokoll" : "/zugang"),
  ].join("\n\n");

/** Wertet neue Einträge des Änderungsprotokolls aus und merkt die E-Mails vor; der Stand der Auswertung geht in derselben Transaktion weiter */
export async function merkeHinweiseVor(): Promise<number> {
  return db.transaction(async (tx) => {
    const [bisher] = await tx.select({ bis: stand.bisSeq }).from(stand).where(eq(stand.id, 1)).for("update");
    const ende = Number((await tx.execute<{ n: string }>(sql`select coalesce(max(seq), 0) as n from audit_log`))[0]!.n);
    // Erster Lauf oder eingespielte Sicherung: nichts nachholen. Im SSO-Modus gibt es keine Hinweise (post.ts)
    if (!bisher || ssoOnly() || ende < bisher.bis) {
      await tx
        .insert(stand)
        .values({ id: 1, bisSeq: ende })
        .onConflictDoUpdate({ target: stand.id, set: { bisSeq: ende } });
      return 0;
    }
    const { auditLog } = schema;
    const rows = await tx
      .select({ seq: auditLog.seq, at: auditLog.at, tabelle: auditLog.tableName, aktion: auditLog.action, alt: auditLog.oldValue, neu: auditLog.newValue })
      .from(auditLog)
      .where(and(sql`${auditLog.seq} > ${bisher.bis}`, lte(auditLog.seq, ende), inArray(auditLog.tableName, tabellen())))
      .orderBy(asc(auditLog.seq))
      .limit(JE_LAUF);
    const neue: (typeof mails.$inferInsert)[] = [];
    for (const row of rows) {
      const eintrag = row as Eintrag;
      for (const hinweis of await hinweise(tx, eintrag)) {
        const empfaenger = await adressen(tx, hinweis.an);
        neue.push(
          ...empfaenger.map((an) => ({
            an,
            konto: hinweis.an === "inhaber" ? null : hinweis.an.konto,
            betreff: `OpenBuch: ${hinweis.betreff}`,
            text: brieftext(hinweis, eintrag.at),
          })),
        );
      }
    }
    if (neue.length > 0) await tx.insert(mails).values(neue);
    const bis = rows.length === JE_LAUF ? rows.at(-1)!.seq : ende;
    if (bis !== bisher.bis) await tx.update(stand).set({ bisSeq: bis }).where(eq(stand.id, 1));
    return neue.length;
  });
}

/** Sendet vorgemerkte Hinweise; ein Fehler versucht es nach 5, 10, 20 … Minuten wieder, höchstens einen Tag später, insgesamt 30 Tage lang */
export async function sendeHinweise(): Promise<{ gesendet: number; fehler: string[] }> {
  await db.delete(mails).where(lt(mails.erstelltAt, sql`now() - make_interval(days => ${TAGE})`));
  if (!(await postMoeglich())) return { gesendet: 0, fehler: [] };
  const faellig = await db
    .update(mails)
    .set({
      versuche: sql`${mails.versuche} + 1`,
      naechsterAt: sql`now() + least(interval '1 day', interval '5 minutes' * power(2, least(${mails.versuche}, 10)))`,
    })
    .where(lte(mails.naechsterAt, sql`now()`))
    .returning();
  const gesendet: number[] = [];
  const fehler: string[] = [];
  for (const { id, an, konto, betreff, text: inhalt } of faellig.sort((a, b) => a.id - b.id)) {
    const absaetze = inhalt.split("\n\n");
    const versand = await (konto ? schickeZumKonto(konto, an, betreff, absaetze) : schicke(an, betreff, absaetze));
    // Ohne Weg zu dieser Person wartet der Hinweis weiter und steht für sie in der App
    if (!versand) continue;
    if (versand.ok) {
      await db.delete(mails).where(eq(mails.id, id));
      gesendet.push(id);
    } else fehler.push(versand.error ?? "E-Mail nicht gesendet.");
  }
  return { gesendet: gesendet.length, fehler };
}

export async function sicherheitshinweise(): Promise<{ gesendet: number; fehler: string[] }> {
  await merkeHinweiseVor();
  return sendeHinweise();
}

interface OffenerHinweis {
  id: number;
  betreff: string;
  satz: string;
}

/** Hinweise an diese Person, die seit ein paar Minuten auf einen Versandweg warten: Sie soll sie trotzdem sehen, neueste zuerst */
export async function offeneHinweise(userId: string): Promise<OffenerHinweis[]> {
  const hier = await wartendeHinweise(userId);
  if (!mehrereFirmen() || istZentrale()) return hier;
  // Was den Zugang betrifft, wartet in der Zentrale; mit Minus, damit sich die Kennungen beider Datenbanken nicht treffen
  return [...hier, ...(await inZentrale(() => wartendeHinweise(userId))).map((hinweis) => ({ ...hinweis, id: -hinweis.id }))];
}

async function wartendeHinweise(userId: string): Promise<OffenerHinweis[]> {
  const an = await db.transaction((tx) => adressen(tx, { konto: userId }));
  if (an.length === 0) return [];
  const rows = await db
    .selectDistinctOn([mails.erstelltAt, mails.betreff], { id: mails.id, betreff: mails.betreff, text: mails.text })
    .from(mails)
    .where(and(inArray(mails.an, an), lt(mails.erstelltAt, sql`now() - interval '5 minutes'`)))
    .orderBy(desc(mails.erstelltAt), asc(mails.betreff))
    .limit(20);
  return rows.map(({ id, betreff, text: inhalt }) => ({ id, betreff: betreff.replace(/^OpenBuch: /, ""), satz: inhalt.split("\n\n")[1] ?? "" }));
}

/** Ein Postfach, das nicht antwortet, soll den Wechsel nicht aufhalten: Es kann der Grund dafür sein */
const WARTEN_MS = 15_000;

/**
 * Warnt alle Inhaber über den bisherigen Versandweg, bevor er sich ändert oder wegfällt. Danach bestimmt der neue, wer die
 * Hinweise und Links zum Passwort liest; wer eine fremde Sitzung nutzt, könnte sie dort abfangen.
 */
export async function warneVorPostwechsel(satz: string): Promise<void> {
  if (ssoOnly() || (await loadMailSettings()) === null) return;
  const hinweis = versandweg(satz);
  const an = await db.transaction((tx) => adressen(tx, "inhaber"));
  const senden = Promise.allSettled(an.map((adresse) => schicke(adresse, `OpenBuch: ${hinweis.betreff}`, brieftext(hinweis, new Date()).split("\n\n"))));
  const frist = new Promise<"frist">((fertig) => setTimeout(() => fertig("frist"), WARTEN_MS).unref());
  const ergebnis = await Promise.race([senden, frist]);
  if (ergebnis === "frist") return logFailure("Hinweis über den bisherigen E-Mail-Zugang", "Keine Antwort");
  for (const e of ergebnis) if (e.status === "rejected") logFailure("Hinweis über den bisherigen E-Mail-Zugang", errorCause(e.reason));
}
