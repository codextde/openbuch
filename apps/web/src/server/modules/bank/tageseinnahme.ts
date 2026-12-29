import {
  inBasisPoints,
  inCents,
  type Tageseinnahme,
  tageseinnahmeFehler,
  tageseinnahmeZeilen as zeilenDesTages,
  BAREINNAHME_BEHANDLUNG_KEYS,
} from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { tageseinnahmen, tageseinnahmeZeilen } from "../../db/openbuch/kasse.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { assertNeverNegative, cashBalance, CashError, type CashEntry, createCashEntryIn, reverseCashEntryIn } from "./cash.ts";
import { storeCashFile } from "./cash-files.ts";
import { bareinnahmeKostenSchema, bareinnahmeKostenstellen, bookCashIncome } from "./cash-income.ts";
import { lockCash } from "./cash-lock.ts";
import type { BankDatei } from "./datei-pruefen.ts";
import { ausgezahlteKarten } from "./kartenzahlungen-lesen.ts";
import { bucheKassenArt } from "./kasse-arten.ts";
import { tageseinnahmeGilt, tagMitNummer, zeilenDerTageseinnahme } from "./tageseinnahme-lesen.ts";

/*
 * Tageseinnahme laut Z-Bon: der Umsatz je Steuersatz, Kartenzahlungen je Anbieter, Trinkgeld, Entnahme und Geld zur Bank
 * in einem Schritt. Jede Zeile bekommt ihre eigene Nummer im Kassenbuch, weil Voranmeldung und EÜR den Steuersatz dort
 * lesen; zusammen gehören sie über openbuch_tageseinnahmen und werden nur gemeinsam storniert.
 */

const betrag = inCents(z.number().int().min(0).max(100_000_000));

export const tageseinnahmeSchema = z.object({
  datum: z.iso.date(),
  zNummer: z.number().int().min(1, "Die Z-Nummer beginnt bei 1.").max(9_999_999).nullable().default(null),
  kasse: z.string().trim().max(60).default(""),
  umsaetze: z
    .array(
      z.object({
        steuer: z.object({ behandlung: z.enum(BAREINNAHME_BEHANDLUNG_KEYS), steuersatz: inBasisPoints(z.number().int().min(0).max(10_000)) }),
        betrag: betrag.refine((b) => b > 0, "Betrag fehlt"),
      }),
    )
    .min(1, "Trage den Umsatz des Tages ein.")
    .max(6),
  karten: z
    .array(z.object({ anbieter: z.string().trim().min(1, "Anbieter fehlt").max(60), betrag: betrag.refine((b) => b > 0, "Betrag fehlt") }))
    .max(10)
    .default([]),
  trinkgeld: betrag.default(0),
  trinkgeldAusgezahlt: z.boolean().default(true),
  privatentnahme: betrag.default(0),
  zurBank: betrag.default(0),
  /** Gezähltes Bargeld nach allen Zeilen des Tages */
  gezaehlt: betrag.nullable().default(null),
  partnerNumber: gbrPartnerNumberSchema.optional(),
  ...bareinnahmeKostenSchema.shape,
});

export type TageseinnahmeInput = z.input<typeof tageseinnahmeSchema>;

export interface GebuchteTageseinnahme {
  id: string;
  nummern: number[];
  /** Gezählt minus Bestand laut Kassenbuch; null ohne Zählung */
  differenz: number | null;
}

async function pruefe(tx: Tx, tag: Tageseinnahme, today: string): Promise<void> {
  if (tag.datum > today) throw new CashError("Das Datum liegt in der Zukunft.");
  const fehler = tageseinnahmeFehler(tag);
  if (fehler) throw new CashError(fehler);
  const schon = tag.zNummer === null ? undefined : await tagMitNummer(tx, tag.kasse, tag.zNummer);
  if (schon) throw new CashError(`Z ${tag.zNummer} ist schon eingetragen, am ${schon.date.split("-").reverse().join(".")}. Jede Nummer geht nur einmal.`);
}

export async function bucheTageseinnahme(actor: string, input: TageseinnahmeInput, today: string, zBon?: BankDatei): Promise<GebuchteTageseinnahme> {
  const { gezaehlt, partnerNumber, kost1Id, kost2Id, ...tag } = tageseinnahmeSchema.parse(input);
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    await pruefe(tx, tag, today);
    const books = await openBooks(tx);
    const kostenstellen = await bareinnahmeKostenstellen(tx, books, { kost1Id, kost2Id }, "Tageseinnahme");
    const datei = zBon && (await storeCashFile(tx, zBon));
    const gebucht: { row: CashEntry; anbieter: string }[] = [];
    for (const zeile of zeilenDesTages(tag)) {
      const { kind, amount, text } = zeile;
      const gemeinsam = { date: tag.datum, text };
      if (kind === "einnahme")
        gebucht.push({ row: await bookCashIncome(tx, books, { ...gemeinsam, amount, angabe: zeile.steuer, kostenstellen }), anbieter: "" });
      else if (kind === "karte" || kind === "trinkgeld")
        gebucht.push({ row: await bucheKassenArt(tx, books, { ...gemeinsam, kind, amount }), anbieter: kind === "karte" ? zeile.anbieter : "" });
      else {
        const partner = kind === "entnahme" ? partnerNumber : undefined;
        gebucht.push({ row: await createCashEntryIn(tx, { ...gemeinsam, kind, amount: -amount, partnerNumber: partner }, today), anbieter: "" });
      }
    }
    await assertNeverNegative(tx, tag.datum, 0);
    const bestand = await cashBalance(tx);
    const [row] = await tx
      .insert(tageseinnahmen)
      .values({ date: tag.datum, zNummer: tag.zNummer, kasse: tag.kasse, gezaehlt, bestand, createdBy: actor })
      .returning({ id: tageseinnahmen.id });
    const id = row!.id;
    await tx.insert(tageseinnahmeZeilen).values(gebucht.map((g) => ({ cashEntryId: g.row.id, tageseinnahmeId: id, anbieter: g.anbieter })));
    if (datei) await tx.insert(schema.cashEntryFiles).values({ cashEntryId: gebucht[0]!.row.id, ...datei });
    return { id, nummern: gebucht.map((g) => g.row.number), differenz: gezaehlt === null ? null : gezaehlt - bestand };
  });
}

export const tagesStornoSchema = z.object({ id: z.uuid(), grund: z.string().trim().max(200).default("") });

/** Alle Zeilen des Tages heute zurück; ihre Z-Nummer ist danach wieder frei */
export async function storniereTageseinnahme(actor: string, input: z.input<typeof tagesStornoSchema>, today: string): Promise<{ nummern: number[] }> {
  const { id, grund } = tagesStornoSchema.parse(input);
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const [tag] = await tx
      .select()
      .from(tageseinnahmen)
      .where(and(eq(tageseinnahmen.id, id), tageseinnahmeGilt));
    if (!tag) throw new CashError("Die Tageseinnahme ist schon storniert.");
    const zeilen = await zeilenDerTageseinnahme(tx, id);
    if (
      (
        await ausgezahlteKarten(
          tx,
          zeilen.map((z) => z.id),
        )
      ).size > 0
    )
      throw new CashError("Eine Auszahlung ist diesen Kartenzahlungen schon zugeordnet. Hebe sie erst im Bankabgleich auf.");
    const nummern: number[] = [];
    // Ausgänge zuerst: Ihre Gegenzeilen bringen Geld zurück
    const reihenfolge = [...zeilen].sort((a, b) => a.amount - b.amount);
    const gegenzeilen: CashEntry[] = [];
    for (const zeile of reihenfolge) gegenzeilen.push(await reverseCashEntryIn(tx, zeile.id, today, { grund, ganzerTag: true }));
    nummern.push(...gegenzeilen.map((g) => g.number));
    await assertNeverNegative(tx, gegenzeilen[0]!.date, 0);
    await tx.insert(tageseinnahmen).values({
      date: gegenzeilen[0]!.date,
      zNummer: tag.zNummer,
      kasse: tag.kasse,
      bestand: await cashBalance(tx),
      reversesId: id,
      createdBy: actor,
    });
    return { nummern };
  });
}
