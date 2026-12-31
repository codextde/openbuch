import type { ShopBestellung } from "@haben/import";
import { and, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db, schema } from "../../db/index.ts";
import type { DraftInput } from "../rechnungen/index.ts";
import { sammelkontakt } from "../rechnungen/index.ts";

/*
 * Kunde einer Bestellung. Wer mit USt-IdNr. und Name oder Postleitzahl oder mit E-Mail-Adresse und Name schon ein Kontakt ist, bekommt die
 * Rechnung als dieser. Die USt-IdNr. allein reicht nicht: Sie ist öffentlich, und im Shop trägt sie der Besteller selbst ein. Alle anderen
 * stehen als einmaliger Empfänger auf der Rechnung und zählen zum Sammelkontakt, damit ein Shop nicht tausend Kontakte anlegt.
 */

/** Leer passt zu nichts */
const gleich = (spalte: AnyPgColumn, wert: string): SQL => sql`(${wert.trim()} <> '' and lower(trim(${spalte})) = lower(${wert.trim()}))`;

async function bekannterKontakt({ ustId, email, rechnung }: ShopBestellung): Promise<string | null> {
  if (!ustId && !email) return null;
  const { contacts } = schema;
  const name = rechnung.firma || rechnung.name;
  const treffer = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        isNull(contacts.archivedAt),
        eq(contacts.isCustomer, true),
        eq(contacts.isSammelkontakt, false),
        or(
          ustId
            ? and(sql`upper(replace(${contacts.ustId}, ' ', '')) = ${ustId}`, or(gleich(contacts.name, name), gleich(contacts.plz, rechnung.plz)))
            : undefined,
          email ? and(gleich(contacts.email, email), gleich(contacts.name, name)) : undefined,
        ),
      ),
    )
    .limit(2);
  return treffer.length === 1 ? treffer[0]!.id : null;
}

export async function kundeDerBestellung(actor: string, b: ShopBestellung): Promise<Pick<DraftInput, "contactId" | "empfaenger">> {
  const contactId = await bekannterKontakt(b);
  if (contactId) return { contactId, empfaenger: null };
  const { firma, name, strasse, zusatz, plz, ort, land } = b.rechnung;
  return {
    contactId: await sammelkontakt(actor),
    empfaenger: {
      name: (firma || name || `Bestellung ${b.nummer}`).slice(0, 200),
      adresszusatz: [firma ? name : "", zusatz].filter(Boolean).join(", ").slice(0, 100),
      strasse: strasse.slice(0, 200),
      plz: plz.slice(0, 10),
      ort: ort.slice(0, 100),
      land,
      email: b.email,
      ustId: b.ustId,
    },
  };
}

/** Lieferanschrift, wenn sie von der Rechnungsanschrift abweicht und vollständig ist */
export function lieferanschrift({ rechnung, lieferung }: ShopBestellung): DraftInput["deliveryAddress"] {
  if (!lieferung) return null;
  const gleich = (["name", "firma", "strasse", "zusatz", "plz", "ort", "land"] as const).every((feld) => lieferung[feld] === rechnung[feld]);
  const { firma, name, strasse, zusatz, plz, ort, land } = lieferung;
  if (gleich || !(firma || name) || !strasse || !plz || !ort || !/^[A-Z]{2}$/.test(land)) return null;
  const adresszusatz = [firma ? name : "", zusatz].filter(Boolean).join(", ").slice(0, 100);
  return { name: (firma || name).slice(0, 200), strasse, plz, ort, land, ...(adresszusatz ? { adresszusatz } : {}) };
}
