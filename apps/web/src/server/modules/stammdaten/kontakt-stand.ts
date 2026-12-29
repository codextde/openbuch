import { and, asc, eq, gt } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

/** Angaben des Kunden, die auf dem Beleg stehen oder ihn vorbelegen, mit ihrem Namen am Kontakt */
const FELDER = [
  ["name", "Name"],
  ["adresszusatz", "Adresszusatz"],
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["ort", "Ort"],
  ["land", "Land"],
  ["ust_id", "USt-IdNr."],
  ["email", "E-Mail"],
  ["leitweg_id", "Leitweg-ID"],
  ["payment_term_days", "Zahlungsziel in Tagen"],
] as const;

export interface Kontaktaenderung {
  feld: (typeof FELDER)[number][0];
  name: string;
  alt: string;
  neu: string;
}

/**
 * Was sich am Kontakt seit `seit` geändert hat. Den Stand davor kennt nur das Audit-Log: Die erste Änderung danach trägt ihn
 * als alten Wert. Wer zurückgestellt hat, was er geändert hatte, bekommt nichts zu sehen
 */
export async function kontaktaenderungen(contactId: string, seit: Date): Promise<Kontaktaenderung[]> {
  const { auditLog: a, contacts: c } = schema;
  const [erste] = await db
    .select({ alt: a.oldValue })
    .from(a)
    .where(and(eq(a.tableName, "contacts"), eq(a.rowId, contactId), eq(a.action, "UPDATE"), gt(a.at, seit)))
    .orderBy(asc(a.id))
    .limit(1);
  if (!erste) return [];
  const [kontakt] = await db.select().from(c).where(eq(c.id, contactId));
  if (!kontakt) return [];
  const jetzt = {
    name: kontakt.name,
    adresszusatz: kontakt.adresszusatz,
    strasse: kontakt.strasse,
    plz: kontakt.plz,
    ort: kontakt.ort,
    land: kontakt.land,
    ust_id: kontakt.ustId,
    email: kontakt.email,
    leitweg_id: kontakt.leitwegId,
    payment_term_days: kontakt.paymentTermDays,
  } satisfies Record<Kontaktaenderung["feld"], unknown>;
  const vorher = erste.alt as Record<string, unknown>;
  return FELDER.flatMap(([feld, name]) => {
    const [alt, neu] = [String(vorher[feld] ?? ""), String(jetzt[feld] ?? "")];
    return feld in vorher && alt !== neu ? [{ feld, name, alt, neu }] : [];
  });
}
