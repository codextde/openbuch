import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { aufgaben as a } from "../../db/openbuch/kontaktpflege.ts";
import { env } from "../../env.ts";
import { ohneZustaendige } from "./aufgaben.ts";

/*
 * Aufgaben im Kalender-Abo der Fristen. Den Link hat oft auch die Steuerberatung, und Aufgaben sind intern: Ein Zusatz im
 * Link schaltet sie frei, und nur OpenBuch kann ihn zum Token ausstellen. Wer den Link ohne ihn hat, kann ihn nicht ergänzen.
 */

const zusatz = (token: string) =>
  createHmac("sha256", Buffer.from(env().HABEN_ENCRYPTION_KEY, "base64")).update(`kalender-aufgaben:${token}`).digest("base64url");

export const aufgabenZusatz = (token: string): string => zusatz(token);

/** Termin wie eine Frist (finanzamt/fristen.ts) */
export interface AufgabenTermin {
  id: string;
  art: "aufgabe";
  datum: string;
  titel: string;
  detail: string;
  status: "offen";
  link: string;
}

/** Offene Aufgaben mit Datum dessen, der das Abo angelegt hat, und solche, die noch niemand hat; ohne gültigen Zusatz keine */
export async function aufgabenFuerKalender(token: string, mitgegeben: string): Promise<AufgabenTermin[]> {
  const [soll, ist] = [Buffer.from(zusatz(token)), Buffer.from(mitgegeben)];
  if (soll.length !== ist.length || !timingSafeEqual(soll, ist)) return [];
  const { company, contacts } = schema;
  const zeilen = await db
    .select({ id: a.id, titel: a.titel, text: a.text, datum: a.faelligAm, kontakt: contacts.name })
    .from(a)
    .innerJoin(company, or(await ohneZustaendige(), eq(a.zustaendig, company.calendarTokenResponsibleId)))
    .leftJoin(contacts, eq(contacts.id, sql`haben_openbuch_aufgabe_kontakt(${a})`))
    .where(and(isNull(a.erledigtAt), isNotNull(a.faelligAm)))
    .orderBy(a.faelligAm)
    .limit(500);
  return zeilen.map(({ id, titel, text, datum, kontakt }) => ({
    id: `aufgabe-${id}`,
    art: "aufgabe",
    datum: datum!,
    titel: `Aufgabe: ${titel}`,
    detail: [kontakt, text].filter(Boolean).join("\n"),
    status: "offen",
    link: `/aufgaben?aufgabe=${id}`,
  }));
}
