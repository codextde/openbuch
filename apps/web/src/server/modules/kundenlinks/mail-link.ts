import { KUNDENLINK_PLATZHALTER } from "@haben/core";
import { withActor } from "../../db/actor.ts";
import type { LinkBeleg } from "./beleg.ts";
import { loadPortalSettings } from "./einstellungen.ts";
import { insertLink, withdrawLink } from "./links.ts";

/*
 * {kundenlink} in einer E-Mail: Im Formular und in einem geplanten Versand steht der Platzhalter, erst beim Senden entsteht
 * der Link. So liegt kein Token in der Datenbank, und jede E-Mail hat ihren eigenen.
 */

interface MitText {
  to: string;
  subject: string;
  body: string;
}

const MUSTER = KUNDENLINK_PLATZHALTER;
/** Ein Link gehört nie in den Betreff: Den zeigen Postfächer und Benachrichtigungen offen */
const ohneImBetreff = (subject: string) => subject.replaceAll(MUSTER, "").trim();

const SATZ = {
  de: {
    angebot: "Hier können Sie das Angebot online ansehen und beantworten:",
    rechnung: "Hier können Sie den Beleg online ansehen:",
    bezahlen: "Hier können Sie die Rechnung online ansehen und bezahlen:",
  },
  en: { angebot: "View the quote online and reply to it here:", rechnung: "View the document online here:", bezahlen: "View and pay the invoice online here:" },
} as const;

/**
 * Vorschlag fürs Formular: Mit „Link in jede E-Mail“ steht der Platzhalter vor der Grußformel, wenn die Vorlage ihn nicht nennt.
 * `bezahlen` für Belege, deren Rechnung der Kunde über den Link bezahlen kann
 */
export async function vorschlagMitKundenlink<T extends { subject: string; body: string }>(
  vorlagen: T[],
  satzArt: keyof (typeof SATZ)["de"],
  language: "de" | "en",
): Promise<T[]> {
  const settings = await loadPortalSettings();
  if (!settings.active) return vorlagen.map((v) => ({ ...v, body: ohneKundenlink(v.body) }));
  if (!settings.linkInMails) return vorlagen;
  const satz = `${SATZ[language][satzArt]}\n${MUSTER}`;
  return vorlagen.map((v) => (v.body.includes(MUSTER) ? v : { ...v, body: vorGruss(v.body, satz) }));
}

/** Vor dem letzten Absatz, das ist in den Vorlagen die Grußformel */
function vorGruss(body: string, satz: string): string {
  const absaetze = body.trimEnd().split(/\n{2,}/);
  return absaetze.length < 2 ? `${body.trimEnd()}\n\n${satz}` : [...absaetze.slice(0, -1), satz, absaetze.at(-1)!].join("\n\n");
}

/** Zeilen, die nur aus dem Platzhalter bestehen, fallen ohne Portal ganz weg, sonst nur er selbst */
export const ohneKundenlink = (body: string) =>
  body.includes(MUSTER)
    ? body
        .split("\n")
        .filter((zeile) => zeile.trim() !== MUSTER)
        .join("\n")
        .replaceAll(MUSTER, "")
    : body;

/**
 * Mit „Link in jede E-Mail“ ein Link je Beleg für eine E-Mail zu mehreren, je Kennung; sonst keiner. Geht sie nicht hinaus, sind alle
 * zurückgezogen.
 */
export async function mitKundenlinks<R extends { ok: boolean; unresolved?: true }>(
  actor: string,
  belege: readonly LinkBeleg[],
  to: string,
  senden: (urls: ReadonlyMap<string, string>) => Promise<R>,
): Promise<R> {
  const { active, linkInMails } = await loadPortalSettings();
  if (!active || !linkInMails) return senden(new Map());
  const links = await withActor(actor, async (tx) => {
    const neu: { beleg: string; id: string; url: string }[] = [];
    for (const beleg of belege) neu.push({ beleg: beleg.id, ...(await insertLink(tx, actor, beleg, { origin: "mail", recipient: to })) });
    return neu;
  });
  const result = await senden(new Map(links.map((l) => [l.beleg, l.url])));
  if (!result.ok && !result.unresolved) for (const { id } of links) await withdrawLink(actor, id);
  return result;
}

/** Sendet mit eingesetztem Link; geht die E-Mail nicht hinaus, ist auch der Link zurückgezogen */
export async function mitKundenlink<T extends MitText, R extends { ok: boolean; unresolved?: true }>(
  actor: string,
  beleg: LinkBeleg,
  mail: T,
  senden: (mail: T) => Promise<R>,
): Promise<R> {
  const subject = ohneImBetreff(mail.subject);
  if (!mail.body.includes(MUSTER)) return senden({ ...mail, subject });
  if (!(await loadPortalSettings()).active) return senden({ ...mail, subject, body: ohneKundenlink(mail.body) });
  const link = await withActor(actor, (tx) => insertLink(tx, actor, beleg, { origin: "mail", recipient: mail.to }));
  const result = await senden({ ...mail, subject, body: mail.body.replaceAll(MUSTER, link.url) });
  if (!result.ok && !result.unresolved) await withdrawLink(actor, link.id);
  return result;
}
