import { aktiveBankverbindungen, compactIban, isValidIban } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { juengsteIbanWechsel } from "./iban-wechsel.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";

/** Bankverbindungen eines Kontakts für das Formular der freien Überweisung, die bevorzugte zuerst */
export async function kontaktZahlungsziele(
  contactId: string,
): Promise<{ name: string; ziele: { iban: string; bic: string; empfaenger: string; bezeichnung: string }[] } | null> {
  const c = schema.contacts;
  const [kontakt] = await db.select({ name: c.name, iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(eq(c.id, contactId));
  if (!kontakt) return null;
  return {
    name: kontakt.name,
    ziele: aktiveBankverbindungen(kontakt).map((b) => ({
      iban: compactIban(b.iban),
      bic: b.bic,
      empfaenger: b.kontoinhaber || kontakt.name,
      bezeichnung: b.bezeichnung,
    })),
  };
}

/** Was zu einer eingegebenen IBAN zu sagen ist, bevor jemand sie speichert */
export async function zahlungszielPruefen({
  iban,
  contactId,
}: {
  iban: string;
  contactId: string | null;
}): Promise<{ sperre: string | null; neuSeit: string | null }> {
  const kompakt = compactIban(iban);
  if (!isValidIban(kompakt)) return { sperre: null, neuSeit: null };
  const grund = (await gesperrteIbans([kompakt])).get(kompakt);
  const wechsel = contactId ? await juengsteIbanWechsel([{ contactId, iban: kompakt }]) : new Map<string, string>();
  return { sperre: grund === undefined ? null : sperrText(grund), neuSeit: wechsel.get(`${contactId} ${kompakt}`) ?? null };
}
