import { addDays, aktiveBankverbindungen, compactIban, datumText, namensschluessel } from "@haben/core";
import { and, gte, inArray, isNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { kontaktAliase } from "../../db/openbuch/kontakte.ts";
import { steuerwege, type UeberweisungArt, ueberweisungsvorlagen } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import { IBAN_WECHSEL_TAGE, juengsteIbanWechsel } from "./iban-wechsel.ts";
import type { Spur } from "./schon-bezahlt.ts";

/*
 * Warnungen, wenn Geld an eine andere IBAN geht als bisher: Ein angeblich neues Konto ist der übliche Weg beim
 * Rechnungsbetrug, und wer Kontakte, Vorlagen oder die IBAN des Finanzamts ändern kann, lenkt damit auch Zahlungen um.
 */

export interface Zahlungsziel {
  key: string;
  art: UeberweisungArt;
  empfaenger: string;
  iban: string | null;
  /** Kontakt, zu dem die Zahlung gehört; bei einem Beleg der, in dem der Lieferant heute aufgeht */
  contactId: string | null;
  /** Beleg ohne Kontakt: Empfänger und Lieferant. Hat ein Kontakt dieses Namens eine andere IBAN, geht nichts ohne Rückfrage hinaus */
  namen?: readonly string[];
}

const seitText = (seit: string, wo: string) =>
  `IBAN erst seit dem ${datumText(seit)} ${wo}, davor eine andere: vor dem Überweisen über einen bekannten Weg nachfragen`;

/** IBANs der Kontakte unter ihrem Namen, ihren gelernten Namen und den Kontoinhabern */
async function kontaktIbans(): Promise<Map<string, { name: string; ibans: string[] }[]>> {
  const c = schema.contacts;
  const [kontakte, aliase] = await Promise.all([
    db.select({ id: c.id, name: c.name, iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(isNull(c.archivedAt)),
    db.select({ contactId: kontaktAliase.contactId, schluessel: kontaktAliase.schluessel }).from(kontaktAliase),
  ]);
  const nachName = new Map<string, { name: string; ibans: string[] }[]>();
  for (const k of kontakte) {
    const verbindungen = aktiveBankverbindungen(k);
    if (verbindungen.length === 0) continue;
    const eintrag = { name: k.name, ibans: verbindungen.map((b) => compactIban(b.iban)) };
    const namen = [k.name, ...verbindungen.map((b) => b.kontoinhaber)].map(namensschluessel);
    for (const s of new Set([...namen, ...aliase.filter((a) => a.contactId === k.id).map((a) => a.schluessel)]))
      if (s) nachName.set(s, [...(nachName.get(s) ?? []), eintrag]);
  }
  return nachName;
}

/** IBANs von Finanzamt, Gemeinde und Vorlagen, die in den letzten Tagen eine andere abgelöst haben */
async function neueIbans(
  ibans: readonly string[],
  now: Date,
): Promise<{ steuer: Map<string, string>; vorlagen: { iban: string; name: string; seit: string }[] }> {
  if (ibans.length === 0) return { steuer: new Map(), vorlagen: [] };
  const seit = new Date(`${addDays(today(now), -IBAN_WECHSEL_TAGE)}T00:00:00Z`);
  const v = ueberweisungsvorlagen;
  const [wege, vorlagen] = await Promise.all([
    db
      .select({ iban: steuerwege.iban, seit: steuerwege.ibanSeit })
      .from(steuerwege)
      .where(and(inArray(steuerwege.iban, [...ibans]), gte(steuerwege.ibanSeit, seit))),
    db
      .select({ iban: v.iban, name: v.name, seit: v.ibanSeit })
      .from(v)
      .where(and(inArray(v.iban, [...ibans]), gte(v.ibanSeit, seit))),
  ]);
  return { steuer: new Map(wege.map((w) => [w.iban, today(w.seit!)])), vorlagen: vorlagen.map((x) => ({ ...x, seit: today(x.seit!) })) };
}

/** Was zu jedem Ziel zu sagen ist, nach Schlüssel */
export async function zielhinweise(ziele: readonly Zahlungsziel[], now = new Date()): Promise<Map<string, Spur[]>> {
  const mitIban = ziele.flatMap((z) => (z.iban ? [{ ...z, iban: compactIban(z.iban) }] : []));
  const namenVon = (z: Zahlungsziel) => (z.art === "frei" && !z.contactId ? [z.empfaenger] : (z.namen ?? []));
  const ohneKontakt = mitIban.filter((z) => namenVon(z).length > 0);
  const [kontakt, neu, namen] = await Promise.all([
    juengsteIbanWechsel(
      mitIban.flatMap(({ contactId, iban }) => (contactId ? [{ contactId, iban }] : [])),
      now,
    ),
    neueIbans(
      mitIban.filter((z) => z.art === "steuer" || z.art === "frei").map((z) => z.iban),
      now,
    ),
    ohneKontakt.length > 0 ? kontaktIbans() : new Map<string, never[]>(),
  ]);
  return new Map(
    mitIban.map((z) => {
      const amKontakt = kontakt.get(`${z.contactId} ${z.iban}`);
      const steuer = z.art === "steuer" ? neu.steuer.get(z.iban) : undefined;
      const vorlagen = z.art === "frei" ? neu.vorlagen.filter((v) => v.iban === z.iban) : [];
      const fremd = namenVon(z)
        .map((name) => namen.get(namensschluessel(name)) ?? [])
        .find((gleichnamig) => gleichnamig.length > 0 && !gleichnamig.some((k) => k.ibans.includes(z.iban)));
      return [
        z.key,
        [
          ...(amKontakt ? [{ text: seitText(amKontakt, "im Kontakt"), fragen: false }] : []),
          ...(steuer ? [{ text: seitText(steuer, "in den Einstellungen"), fragen: false }] : []),
          ...vorlagen.map((v) => ({ text: seitText(v.seit, `in der Vorlage „${v.name}“`), fragen: false })),
          ...(fremd
            ? [
                {
                  text: `Im Kontakt ${fremd[0]!.name} steht eine andere IBAN: vor dem Überweisen über einen bekannten Weg nachfragen`,
                  fragen: z.art === "beleg",
                },
              ]
            : []),
        ],
      ] as const;
    }),
  );
}
