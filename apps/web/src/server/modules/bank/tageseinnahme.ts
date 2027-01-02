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
import { openBooks, periodReported } from "../buchhaltung/index.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { assertNeverNegative, cashBalance, CashError, type CashEntry, createCashEntryIn, reverseCashEntryIn } from "./cash.ts";
import { storeCashFile } from "./cash-files.ts";
import { bareinnahmeKostenSchema, bareinnahmeKostenstellen, bookCashIncome, nachtragSchema } from "./cash-income.ts";
import { lockCash } from "./cash-lock.ts";
import type { BankDatei } from "./datei-pruefen.ts";
import { ausgezahlteKarten } from "./kartenzahlungen-lesen.ts";
import { kassenStornoSchema } from "./kasse-aendern.ts";
import { bucheKassenArt, offenesTrinkgeld } from "./kasse-arten.ts";
import { merkeNachtrag, pruefeTageseinnahme } from "./openbuch/ladenkasse-pflicht.ts";
import { tageseinnahmeGilt, tagMitNummer, zeilenDerTageseinnahme } from "./tageseinnahme-lesen.ts";

/*
 * Tageseinnahme laut Z-Bon: der Umsatz je Steuersatz, Kartenzahlungen je Anbieter, Trinkgeld, Entnahme und Geld zur Bank
 * in einem Schritt. Jede Zeile bekommt ihre eigene Nummer im Kassenbuch, weil Voranmeldung und EÜR den Steuersatz dort
 * lesen; zusammen gehören sie über openbuch_tageseinnahmen und werden nur gemeinsam storniert.
 */

const betrag = inCents(z.number().int().min(0).max(100_000_000, "Ein einzelner Betrag geht nur bis 1.000.000 €."));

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
    .max(6),
  karten: z
    .array(z.object({ anbieter: z.string().trim().min(1, "Anbieter fehlt").max(60), betrag: betrag.refine((b) => b > 0, "Betrag fehlt") }))
    .max(10, "Mehr als 10 Kartenanbieter gehen an einem Tag nicht.")
    .default([]),
  trinkgeld: betrag.default(0),
  trinkgeldAusgezahlt: z.boolean().default(true),
  privatentnahme: betrag.default(0),
  zurBank: betrag.default(0),
  /** Gezähltes Bargeld nach allen Zeilen des Tages */
  gezaehlt: betrag.nullable().default(null),
  partnerNumber: gbrPartnerNumberSchema.optional(),
  /** Warum ein Tag ohne Z-Nummer aus der Zeit vor der Ladenkasse erst jetzt kommt */
  nachtrag: nachtragSchema,
  ...bareinnahmeKostenSchema.shape,
});

export type TageseinnahmeInput = z.input<typeof tageseinnahmeSchema>;

export interface GebuchteTageseinnahme {
  id: string;
  nummern: number[];
  /** Gezählt minus Bestand laut Kassenbuch am Ende des Tages; null ohne Zählung */
  differenz: number | null;
}

async function pruefe(tx: Tx, tag: Tageseinnahme, today: string, grund: string): Promise<string | null> {
  if (tag.datum > today) throw new CashError("Das Datum liegt in der Zukunft.");
  const fehler = tageseinnahmeFehler(tag);
  if (fehler) throw new CashError(fehler);
  const nachtrag = await pruefeTageseinnahme(tx, tag, grund);
  const schon = tag.zNummer === null ? undefined : await tagMitNummer(tx, tag.kasse, tag.zNummer);
  if (schon) throw new CashError(`Z ${tag.zNummer} ist schon eingetragen, am ${schon.date.split("-").reverse().join(".")}. Jede Nummer geht nur einmal.`);
  return nachtrag;
}

export const bucheTageseinnahme = (actor: string, input: TageseinnahmeInput, today: string, zBon?: BankDatei): Promise<GebuchteTageseinnahme> =>
  withActor(actor, (tx) => bucheTageseinnahmeIn(tx, actor, input, today, { zBon }));

/** In einer laufenden Transaktion; `kassenId` ist die ID der Kasse aus dem Export, wenn der Tag aus einer Datei kommt */
export async function bucheTageseinnahmeIn(
  tx: Tx,
  actor: string,
  input: TageseinnahmeInput,
  today: string,
  { zBon, kassenId = null }: { zBon?: BankDatei; kassenId?: string | null } = {},
): Promise<GebuchteTageseinnahme> {
  const { gezaehlt, partnerNumber, kost1Id, kost2Id, nachtrag: grund, ...tag } = tageseinnahmeSchema.parse(input);
  await lockCash(tx);
  const nachtrag = await pruefe(tx, tag, today, grund);
  const books = await openBooks(tx);
  const kostenstellen = await bareinnahmeKostenstellen(tx, books, { kost1Id, kost2Id }, "Tageseinnahme");
  const datei = zBon && (await storeCashFile(tx, zBon));
  const gebucht: { row: CashEntry; anbieter: string }[] = [];
  for (const zeile of zeilenDesTages(tag)) {
    const { kind, amount, text } = zeile;
    const gemeinsam = { date: tag.datum, text };
    if (kind === "einnahme") {
      const row = await bookCashIncome(tx, books, { ...gemeinsam, amount, angabe: zeile.steuer, kostenstellen });
      await merkeNachtrag(tx, actor, row.id, nachtrag);
      gebucht.push({ row, anbieter: "" });
    } else if (kind === "karte" || kind === "trinkgeld")
      gebucht.push({ row: await bucheKassenArt(tx, books, { ...gemeinsam, kind, amount }), anbieter: kind === "karte" ? zeile.anbieter : "" });
    else {
      const partner = kind === "entnahme" ? partnerNumber : undefined;
      gebucht.push({ row: await createCashEntryIn(tx, { ...gemeinsam, kind, amount: -amount, partnerNumber: partner }, today), anbieter: "" });
    }
  }
  await assertNeverNegative(tx, tag.datum, 0);
  // Nachgetragen zählt der Bestand jenes Tages, nicht der von heute
  const bestand = await cashBalance(tx, tag.datum);
  const [row] = await tx
    .insert(tageseinnahmen)
    .values({ date: tag.datum, zNummer: tag.zNummer, kasse: tag.kasse, kassenId, gezaehlt, bestand, createdBy: actor })
    .returning({ id: tageseinnahmen.id });
  const id = row!.id;
  if (gebucht.length > 0)
    await tx.insert(tageseinnahmeZeilen).values(gebucht.map((g) => ({ cashEntryId: g.row.id, tageseinnahmeId: id, anbieter: g.anbieter })));
  else if (datei) throw new CashError("Ohne Umsatz gibt es keine Zeile, an der der Z-Bon hängen könnte. Trage ihn ohne Datei ein und bewahre ihn auf.");
  if (datei) await tx.insert(schema.cashEntryFiles).values({ cashEntryId: gebucht[0]!.row.id, ...datei });
  return { id, nummern: gebucht.map((g) => g.row.number), differenz: gezaehlt === null ? null : gezaehlt - bestand };
}

export const tagesStornoSchema = kassenStornoSchema;

/** Alle Zeilen des Tages zurück, heute oder an ihrem Tag; die Z-Nummer ist danach wieder frei */
export async function storniereTageseinnahme(actor: string, input: z.input<typeof tagesStornoSchema>, today: string): Promise<{ nummern: number[] }> {
  const { id, grund, am } = tagesStornoSchema.parse(input);
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const [tag] = await tx
      .select()
      .from(tageseinnahmen)
      .where(and(eq(tageseinnahmen.id, id), tageseinnahmeGilt));
    if (!tag) throw new CashError("Die Tageseinnahme ist schon storniert.");
    if (am === "ursprung" && (await periodReported(tx, tag.date))) {
      throw new CashError("Der Zeitraum dieses Tages ist schon gemeldet oder abgeschlossen. Storniere mit dem heutigen Datum.");
    }
    const datum = am === "heute" ? today : tag.date;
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
    // Ausgänge zuerst: Ihre Gegenzeilen bringen Geld zurück
    const reihenfolge = [...zeilen].sort((a, b) => a.amount - b.amount);
    const gegenzeilen: CashEntry[] = [];
    for (const zeile of reihenfolge) gegenzeilen.push(await reverseCashEntryIn(tx, zeile.id, datum, { grund, ganzerTag: true }));
    if ((await offenesTrinkgeld(tx)) < 0) throw new CashError("Trinkgeld dieses Tages ist schon ausgezahlt. Storniere zuerst die Auszahlung.");
    await assertNeverNegative(tx, datum, 0);
    await tx.insert(tageseinnahmen).values({
      date: datum,
      zNummer: tag.zNummer,
      kasse: tag.kasse,
      kassenId: tag.kassenId,
      bestand: await cashBalance(tx, datum),
      reversesId: id,
      createdBy: actor,
    });
    return { nummern: gegenzeilen.map((g) => g.number) };
  });
}
