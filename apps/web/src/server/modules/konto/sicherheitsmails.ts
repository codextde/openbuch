import { and, asc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { formatDateTime } from "../../../lib/format.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openbuchSicherheitsmails as mails, openbuchSicherheitStand as stand, openbuchZweitadressen as zweitadressen } from "../../db/openbuch/konto.ts";
import { openbuchAnmeldungen } from "../../db/openbuch/protokoll.ts";
import { inZentrale, istZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { postBereit, schicke, seite } from "./post.ts";

/*
 * Sicherheitshinweise per E-Mail: Anmeldung mit einem neuen Gerät, geänderte Zugangsdaten, neue Bankverbindung auf Rechnungen,
 * neues API-Token, Bankzugang und Freigabe von Zahlungen. Sie entstehen jede Minute aus dem Änderungsprotokoll; so fehlt keiner, egal welcher Weg etwas geändert
 * hat. Was die Person betrifft, geht an ihre Anmelde- und ihre zweite Adresse, was die Firma betrifft, an alle Inhaber.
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

const KONTO = ["user", "user_logins", "password_changes", "passkey", "openbuch_zweitadressen", "openbuch_vertraute_browser"];
const FIRMA = ["bankverbindungen", "company", "token_events", "openbuch_sicherheitsmeldungen"];
/** Mit mehreren Firmen stehen die Zugänge in der Zentrale; in den Firmen sind sie nur eingetragen */
const tabellen = () => (mehrereFirmen() ? (istZentrale() ? KONTO : FIRMA) : [...KONTO, ...FIRMA]);
const JE_LAUF = 500;
const VERSUCHE = 6;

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
    case "company":
      return aktion === "UPDATE" && anders(eintrag, "iban")
        ? [bankverbindung(`Neue Rechnungen nennen jetzt ${ibanEnde(neu?.iban)}, bisher ${ibanEnde(alt?.iban)}.`)]
        : [];
    case "token_events":
      if (!["angelegt", "reaktiviert"].includes(text(werte.action))) return [];
      return [
        {
          an: "inhaber",
          betreff: "Neuer Zugang für ein Programm",
          satz: `${werte.kind === "api" ? "Ein API-Token" : "Ein Kalender-Abo"} wurde ${text(werte.action)}.`,
        },
      ];
    // Bankzugang und Freigabe von Zahlungen (bank/openbuch/sicherheitsmeldung.ts)
    case "openbuch_sicherheitsmeldungen":
      return [{ an: "inhaber", betreff: text(werte.titel), satz: text(werte.text) }];
    default:
      return [];
  }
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
  const senden = await postBereit();
  return db.transaction(async (tx) => {
    const [bisher] = await tx.select({ bis: stand.bisSeq }).from(stand).where(eq(stand.id, 1)).for("update");
    const ende = Number((await tx.execute<{ n: string }>(sql`select coalesce(max(seq), 0) as n from audit_log`))[0]!.n);
    // Erster Lauf nach einer eingespielten Sicherung: nichts nachholen
    if (!bisher || !senden || ende < bisher.bis) {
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
        neue.push(...empfaenger.map((an) => ({ an, betreff: `OpenBuch: ${hinweis.betreff}`, text: brieftext(hinweis, eintrag.at) })));
      }
    }
    if (neue.length > 0) await tx.insert(mails).values(neue);
    const bis = rows.length === JE_LAUF ? rows.at(-1)!.seq : ende;
    if (bis !== bisher.bis) await tx.update(stand).set({ bisSeq: bis }).where(eq(stand.id, 1));
    return neue.length;
  });
}

/** Sendet vorgemerkte Hinweise; ein Fehler versucht es nach 5, 10, 20 … Minuten wieder, danach fällt der Hinweis weg */
export async function sendeHinweise(): Promise<{ gesendet: number; fehler: string[] }> {
  if (!(await postBereit())) {
    await db.delete(mails).where(lt(mails.erstelltAt, sql`now() - interval '1 day'`));
    return { gesendet: 0, fehler: [] };
  }
  const faellig = await db
    .update(mails)
    .set({ versuche: sql`${mails.versuche} + 1`, naechsterAt: sql`now() + interval '5 minutes' * power(2, ${mails.versuche})` })
    .where(lte(mails.naechsterAt, sql`now()`))
    .returning();
  const fehler: string[] = [];
  for (const { id, an, betreff, text: inhalt, versuche } of faellig.sort((a, b) => a.id - b.id)) {
    const { ok, error } = await schicke(an, betreff, inhalt.split("\n\n"));
    if (!ok) fehler.push(error ?? "E-Mail nicht gesendet.");
    if (ok || versuche >= VERSUCHE) await db.delete(mails).where(eq(mails.id, id));
  }
  return { gesendet: faellig.length - fehler.length, fehler };
}

export async function sicherheitshinweise(): Promise<{ gesendet: number; fehler: string[] }> {
  await merkeHinweiseVor();
  return sendeHinweise();
}
