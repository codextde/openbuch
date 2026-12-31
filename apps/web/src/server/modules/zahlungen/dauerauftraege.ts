import { addDays, isValidIban, pain001 } from "@haben/core";
import { type Dauerauftragsplan, fintsDauerauftraege, type FintsZahlungssitzung, zahlungBeenden } from "@haben/import";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { type Dauerauftragsangaben, zahlungsauftraege } from "../../db/openbuch/zahlungsauftraege.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { auftraggeber, newId, zahlungszugang } from "../bank/index.ts";
import { artPruefen, schonAngelegt, sendenErlaubt, zweitePersonNoetig } from "./auftrag-anlegen.ts";
import { schrittSchreiben } from "./auftrag-stand.ts";
import { type Dialoglauf, dialogBeginnen, nichtGesendet, solangeVerbunden, tanSchritt } from "./bankdialog.ts";
import { dauerauftraegeMerken, type Dauerauftragszeile, geholteDauerauftraege } from "./dauerauftrag-liste.ts";
import { betragSchema, zahlungszielSchema } from "./eingabe.ts";
import { siehtNachLohnAus } from "./lohn-erkennen.ts";
import { GLEICHE_TAGE, schonBezahlt } from "./schon-bezahlt.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Zahlungsschritt } from "./zahlungsschritt.ts";
import { zielhinweise } from "./zielhinweise.ts";

/* Daueraufträge liegen bei der Bank. OpenBuch listet sie, richtet neue ein und löscht; ändern heißt löschen und neu einrichten */

export const RHYTHMEN = ["woechentlich", "monatlich", "vierteljaehrlich", "halbjaehrlich", "jaehrlich"] as const;
const MONATE = { monatlich: 1, vierteljaehrlich: 3, halbjaehrlich: 6, jaehrlich: 12 } as const;

export const dauerauftragSchema = zahlungszielSchema.omit({ contactId: true }).extend({
  schluessel: z.uuid(),
  bankAccountId: z.uuid(),
  betrag: betragSchema,
  ab: z.iso.date(),
  bis: z.iso.date().nullable(),
  rhythmus: z.enum(RHYTHMEN),
});

/** Zum Löschen nennt der Browser nur die Referenz; was die Bank bekommt, steht in ihrer Liste (dauerauftrag-liste.ts) */
export const dauerauftragLoeschenSchema = z.object({ schluessel: z.uuid(), bankAccountId: z.uuid(), referenz: z.string().min(1).max(40) });

/** Am 31. eines Monats heißt am letzten (99, Data Dictionary „Ausführungstage pro Monat“); Wochentag 1 ist Montag */
export function dauerauftragsplan(ab: string, bis: string | null, rhythmus: (typeof RHYTHMEN)[number]): Dauerauftragsplan {
  if (rhythmus === "woechentlich") return { ab, einheit: "W", turnus: 1, tag: new Date(`${ab}T00:00:00Z`).getUTCDay() || 7, bis };
  const tag = Number(ab.slice(8));
  return { ab, einheit: "M", turnus: MONATE[rhythmus], tag: tag === 31 ? 99 : tag, bis };
}

interface Neu {
  actor: string;
  art: "dauerauftrag" | "dauerauftrag_loeschen";
  schluessel: string;
  bankAccountId: string;
  betrag: number;
  ausfuehrung: string;
  dauerauftrag: Dauerauftragsangaben;
}

/** Legt den Auftrag an; gesendet wird er wie jeder andere (auftrag-senden.ts) */
async function anlegen({ actor, art, schluessel, bankAccountId, betrag, ausfuehrung, dauerauftrag }: Neu): Promise<string> {
  const [vorhanden] = await schonAngelegt(actor, schluessel);
  if (vorhanden) return vorhanden;
  const zugang = await zahlungszugang(actor, bankAccountId);
  artPruefen(zugang.arten, art, zugang.bankName);
  return withActor(actor, async (tx) => {
    const werte = { bankAccountId, schluessel, art, summe: betrag, anzahl: 1, ausfuehrung, dauerauftrag, createdBy: actor };
    const zweitePerson = await zweitePersonNoetig({ actor, art, summe: betrag }, tx);
    const [auftrag] = await tx
      .insert(zahlungsauftraege)
      .values({ ...werte, zweitePerson })
      .returning();
    await schrittSchreiben(tx, actor, auftrag!, { stand: "vorbereitet" });
    return auftrag!.id;
  });
}

export async function dauerauftragEinrichten(actor: string, eingabe: z.output<typeof dauerauftragSchema>, now = new Date()): Promise<string> {
  await sendenErlaubt();
  const { bankAccountId, schluessel, empfaenger, iban, bic, betrag, zweck, ab, bis, rhythmus } = eingabe;
  if (ab <= today(now)) throw new ZahlungError("Der erste Ausführungstag liegt frühestens morgen.");
  if (bis && bis < ab) throw new ZahlungError("Der letzte Ausführungstag liegt vor dem ersten.");
  const grund = (await gesperrteIbans([iban])).get(iban);
  if (grund !== undefined) throw new ZahlungError(sperrText(grund));
  const { bic: bankBic } = await zahlungszugang(actor, bankAccountId);
  const { debtor } = await auftraggeber(bankAccountId, ab, now);
  const id = newId();
  const datei = pain001({
    messageId: id,
    paymentInfoId: `${id}-1`,
    createdAt: now.toISOString().slice(0, 19),
    // Den Rhythmus nennen die Dauerauftragsdetails; ein Datum trägt nur eine terminierte Überweisung
    executionDate: "1999-01-01",
    debtor: { ...debtor, bic: bankBic ?? undefined },
    transactions: [{ endToEndId: "NOTPROVIDED", amount: betrag, creditor: { name: empfaenger, iban, ...(bic ? { bic } : {}) }, remittance: zweck }],
    batchBooking: null,
  });
  if (!datei.ok) throw new ZahlungError(datei.problems.join(" "));
  const ziel = { key: "", art: "frei" as const, empfaenger, iban, betrag, zweck, contactId: null, seit: addDays(today(now), -GLEICHE_TAGE) };
  const [zuIban, spuren] = await Promise.all([zielhinweise([ziel], now), schonBezahlt([ziel], now)]);
  const hinweise = [...(zuIban.get("") ?? []), ...(spuren.get("") ?? [])].map((s) => s.text);
  const lohn = sichtDerAnfrage()("lohn") && (await siehtNachLohnAus([{ iban, zweck }]))[0]!;
  const dauerauftrag = { empfaenger, iban, zweck, plan: dauerauftragsplan(ab, bis, rhythmus), pain: datei.xml, hinweise, lohn };
  return anlegen({ actor, art: "dauerauftrag", schluessel, bankAccountId, betrag, ausfuehrung: ab, dauerauftrag });
}

export async function dauerauftragLoeschen(
  actor: string,
  { schluessel, bankAccountId, referenz }: z.output<typeof dauerauftragLoeschenSchema>,
  now = new Date(),
): Promise<string> {
  await sendenErlaubt();
  const alt = geholteDauerauftraege(actor, bankAccountId)?.dauerauftraege.find((d) => d.referenz === referenz && (!d.lohn || sichtDerAnfrage()("lohn")));
  if (!alt) throw new ZahlungError("Die Liste ist veraltet. Hole die Daueraufträge noch einmal von der Bank.");
  const { empfaenger, iban, betrag, zweck, plan, pain, descriptor, auftragsnummer, loeschbar, lohn } = alt;
  if (!loeschbar || !auftragsnummer) throw new ZahlungError("Diesen Dauerauftrag lässt die Bank über FinTS nicht löschen.");
  const dauerauftrag = { empfaenger, iban, zweck, plan, pain, descriptor, auftragsnummer, lohn };
  return anlegen({ actor, art: "dauerauftrag_loeschen", schluessel, bankAccountId, betrag, ausfuehrung: today(now), dauerauftrag });
}

export type { Dauerauftragszeile } from "./dauerauftrag-liste.ts";
/** `ohneLohn`: so viele sehen nach Lohn aus und fehlen, weil die Person das Recht „Lohn“ nicht hat */
export type Dauerauftragsliste = { art: "liste"; dauerauftraege: Dauerauftragszeile[]; ohneLohn: number };

async function laden(
  l: Dialoglauf,
  sitzung: FintsZahlungssitzung,
  konto: { id: string; iban: string; bic: string | null },
  weiter?: { tan?: string },
): Promise<Dauerauftragsliste | Zahlungsschritt> {
  const antwort = await fintsDauerauftraege(sitzung, konto, weiter);
  if (antwort.art === "tan") {
    const schritt = tanSchritt(l, antwort.anfrage, null, null, (tan) => laden(l, sitzung, konto, tan ? { tan } : {}));
    return solangeVerbunden(l, schritt, nichtGesendet);
  }
  await zahlungBeenden(sitzung);
  if (antwort.art !== "ok") return { ...nichtGesendet(""), meldung: antwort.meldung };
  const lohn = await siehtNachLohnAus(antwort.wert);
  const alle = dauerauftraegeMerken(
    l.actor,
    konto.id,
    antwort.wert.map((d, i) => ({ ...d, lohn: lohn[i]! })),
  );
  const sichtbar = alle.filter((d) => !d.lohn || sichtDerAnfrage()("lohn"));
  return { art: "liste", dauerauftraege: sichtbar, ohneLohn: alle.length - sichtbar.length };
}

/** Holt die Daueraufträge eines Kontos bei der Bank; OpenBuch speichert sie nicht */
export async function dauerauftraegeAbrufen(actor: string, bankAccountId: string): Promise<Dauerauftragsliste | Zahlungsschritt> {
  await sendenErlaubt();
  const zugang = await zahlungszugang(actor, bankAccountId);
  if (!zugang.arten.includes("dauerauftraege")) throw new ZahlungError(`${zugang.bankName} gibt Daueraufträge dieses Kontos nicht über FinTS heraus.`);
  const [konto] = await db.select({ iban: schema.bankAccounts.iban }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, bankAccountId));
  if (!konto?.iban || !isValidIban(konto.iban)) throw new ZahlungError("Dieses Konto hat keine IBAN.");
  const l = { actor, zugang };
  return dialogBeginnen(l, (sitzung) => laden(l, sitzung, { id: bankAccountId, iban: konto.iban!, bic: zugang.bic }));
}
