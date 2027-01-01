import { formatEuro } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { BESTAETIGEN_HOECHSTENS } from "../../../lib/bestaetigen-grenze.ts";
import type { BetroffeneVoranmeldung } from "../../../lib/voranmeldung-frage.ts";
import { bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { VoranmeldungFrage } from "../buchhaltung/index.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { allocate, type AllocationInput } from "./allocation.ts";
import { noteSchema } from "./allocation-notes.ts";
import { BankError } from "./bank-error.ts";
import { kategorieAngabeSchema } from "./direkt-kategorie.ts";
import { markierePrivat } from "./privat.ts";

/*
 * Aktionen für mehrere markierte Umsätze der Bankliste. Anders als beim Bestätigen von Vorschlägen (bestaetigen.ts, alles
 * oder nichts) bucht hier jeder Umsatz für sich: Scheitert einer, etwa in einem abgeschlossenen Jahr, bleiben die übrigen
 * gebucht, und das Ergebnis nennt ihn mit dem Grund.
 */

export const umsatzIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(BESTAETIGEN_HOECHSTENS, `Höchstens ${BESTAETIGEN_HOECHSTENS} Umsätze auf einmal.`)
  .transform((ids) => [...new Set(ids)]);

export interface Sammelergebnis {
  erledigt: number;
  /** `voranmeldungen` nennt die abgegebenen Voranmeldungen, nach denen vorher zu fragen ist (#4413); gebucht ist der Umsatz dann nicht */
  fehler: { id: string; umsatz: string; grund: string; voranmeldungen?: BetroffeneVoranmeldung[] }[];
}

interface Umsatz {
  id: string;
  bookingDate: string;
  amount: number;
  open: number;
  counterpartyName: string;
  purpose: "geschaeft" | "privat" | string;
}

const tag = (iso: string) => iso.split("-").reverse().join(".");
const nameVon = (u: Umsatz) => `${u.counterpartyName || "Ohne Name"} vom ${tag(u.bookingDate)}, ${formatEuro(u.amount)}`;

async function umsaetzeLaden(ids: readonly string[]): Promise<Umsatz[]> {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const zeilen = await db
    .select({
      id: t.id,
      bookingDate: t.bookingDate,
      amount: t.amount,
      open: bankOpenAmountSql.mapWith(Number),
      counterpartyName: t.counterpartyName,
      purpose: a.purpose,
    })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(inArray(t.id, [...ids]));
  // Der älteste zuerst: Bei Ist-Versteuerung und Teilbeträgen zählt die Folge der Zahlungen
  return zeilen.sort((x, y) => x.bookingDate.localeCompare(y.bookingDate) || x.id.localeCompare(y.id));
}

/** Führt `arbeit` je Umsatz in ihrer eigenen Transaktion aus und sammelt, was nicht ging */
export async function jeUmsatz(ids: readonly string[], arbeit: (umsatz: Umsatz) => Promise<void>): Promise<Sammelergebnis> {
  const umsaetze = await umsaetzeLaden(ids);
  const ergebnis: Sammelergebnis = { erledigt: 0, fehler: [] };
  for (const umsatz of umsaetze) {
    try {
      await arbeit(umsatz);
      ergebnis.erledigt += 1;
    } catch (error) {
      if (!(error instanceof UserError)) console.error("Sammelaktion", umsatz.id, error);
      ergebnis.fehler.push({
        id: umsatz.id,
        umsatz: nameVon(umsatz),
        grund: error instanceof UserError ? error.message : "Unerwarteter Fehler, gebucht wurde nichts.",
        ...(error instanceof VoranmeldungFrage && { voranmeldungen: error.betroffen }),
      });
    }
  }
  return ergebnis;
}

/** Wie `Umsatz` auf dem Bildschirm: Ein inzwischen zugeordneter Umsatz wird nicht noch einmal angefasst */
function mussOffenSein(umsatz: Umsatz) {
  if (umsatz.open === 0) throw new BankError("Der Umsatz ist schon zugeordnet.");
}

export const sammelKategorieSchema = z.object({
  transactionIds: umsatzIdsSchema,
  /** Eine Kategorie oder eine der Buchungsarten mit festem Konto */
  kategorie: z.union([z.enum(["gebuehren", "zinsertrag"]), kategorieAngabeSchema]),
  /** Ohne Angabe gilt je Umsatz die Vorgabe seines Kontos */
  kost1Id: z.uuid().nullish(),
  kost2Id: z.uuid().nullish(),
  note: noteSchema.optional(),
});

/** Bucht alle Umsätze auf dieselbe Kategorie; nur Eingänge oder nur Ausgänge */
export async function kategorisiereUmsaetze(actor: string, input: z.infer<typeof sammelKategorieSchema>): Promise<Sammelergebnis> {
  const { transactionIds, kategorie, kost1Id, kost2Id, note } = input;
  if (typeof kategorie !== "string" && kategorie.kategorie === "steuerfrei") {
    throw new BankError("Steuerfreie Erlöse brauchen je Umsatz Leistungsdatum und Befreiungsvorschrift. Buche sie einzeln.");
  }
  const umsaetze = await umsaetzeLaden(transactionIds);
  const richtungen = new Set(umsaetze.map((u) => Math.sign(u.amount)));
  if (richtungen.size > 1) {
    throw new BankError("Eine Kategorie gilt für Eingänge oder für Ausgänge. Markiere nur eines von beiden. Gebucht wurde nichts.");
  }
  if (typeof kategorie !== "string" && kategorie.oss && richtungen.has(-1)) {
    throw new BankError("Eine Erstattung zählt zum Tag des ursprünglichen Verkaufs. Buche sie einzeln und gib ihn dort an.");
  }
  return jeUmsatz(transactionIds, async (umsatz) => {
    mussOffenSein(umsatz);
    const basis = { transactionId: umsatz.id, amount: umsatz.open, offen: umsatz.open, kost1Id, kost2Id, note };
    if (typeof kategorie === "string") return allocate(actor, { kind: kategorie, ...basis });
    // Steuer des Ziellands: Das Land gilt für alle, als Tag der Leistung zählt je Umsatz der Tag der Zahlung
    const oss = kategorie.oss && { ...kategorie.oss, leistungstag: umsatz.bookingDate };
    const buchung: AllocationInput = { kind: "kategorie", kategorie: { ...kategorie, oss }, ...basis };
    await allocate(actor, buchung);
  });
}

export const sammelPrivatSchema = z.object({ transactionIds: umsatzIdsSchema, partnerNumber: gbrPartnerNumberSchema.optional() });

/**
 * Bucht die Umsätze der Geschäftskonten als Privatentnahme oder Privateinlage, in GmbH und UG auf das Verrechnungskonto des
 * Gesellschafters. Auf einem privaten Konto wird nichts gebucht: Dort bekommt der Umsatz die Kennzeichnung „kein Betriebsvorgang“.
 */
export function privatSammel(actor: string, { transactionIds, partnerNumber }: z.infer<typeof sammelPrivatSchema>): Promise<Sammelergebnis> {
  return jeUmsatz(transactionIds, async (umsatz) => {
    mussOffenSein(umsatz);
    if (umsatz.purpose === "privat") return markierePrivat(actor, umsatz.id);
    await allocate(actor, { kind: "privat", transactionId: umsatz.id, amount: umsatz.open, offen: umsatz.open, partnerNumber });
  });
}
