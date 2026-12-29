import { type Cents, monatsname } from "@haben/core";
import { buildLohnquittungPdf, companyFilename } from "@haben/dokumente";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { lohnBarzahlungen as tabelle } from "../../db/openbuch/lohn-zahlungen.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { gebuchteAbrechnungen, sperreLohnzahlung } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { lockCash } from "./cash-lock.ts";
import { assertNeverNegative, CashError } from "./cash.ts";
import { bucheKassenArt } from "./kasse-arten.ts";

/*
 * Lohn bar aus der Kasse (docs/lohn-buchung.md): eine Zeile im Kassenbuch gegen die Verbindlichkeit der Abrechnung und eine
 * Quittung zum Unterschreiben. Storniert wird im Kassenbuch; danach gilt die Abrechnung wieder als offen.
 */

export interface LohnBarzahlung {
  cashEntryId: string;
  /** Laufende Nummer im Kassenbuch */
  nummer: number;
  datum: string;
  betrag: Cents;
}

/** Je Abrechnung die Barzahlung, die im Kassenbuch noch gilt */
export async function lohnBarzahlungen(payslipIds: string[], q: Db | Tx = db): Promise<Map<string, LohnBarzahlung>> {
  if (payslipIds.length === 0) return new Map();
  const c = schema.cashEntries;
  const zeilen = await q
    .select({ payslipId: tabelle.payslipId, cashEntryId: c.id, nummer: c.number, datum: c.date, amount: c.amount })
    .from(tabelle)
    .innerJoin(c, eq(c.id, tabelle.cashEntryId))
    .where(and(inArray(tabelle.payslipId, payslipIds), sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`));
  return new Map(zeilen.map(({ payslipId, amount, ...z }) => [payslipId, { ...z, betrag: -amount }]));
}

export const lohnBarSchema = z.object({ payslipId: z.uuid(), date: z.iso.date() });

/** Bucht die Auszahlung aus der Kasse; `today` begrenzt den Tag */
export function zahleLohnBar(actor: string, input: z.input<typeof lohnBarSchema>, today: string): Promise<LohnBarzahlung> {
  const { payslipId, date } = lohnBarSchema.parse(input);
  if (date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    await sperreLohnzahlung(tx);
    const abrechnung = await auszuzahlen(tx, payslipId);
    const books = await openBooks(tx);
    if (!(await gebuchteAbrechnungen([payslipId], tx, books.kontenrahmen)).has(payslipId))
      throw new CashError("Die Abrechnung ist noch nicht gebucht. Buche sie zuerst, sonst fehlt die Verbindlichkeit zur Auszahlung.");
    const schon = (await lohnBarzahlungen([payslipId], tx)).get(payslipId);
    if (schon) throw new CashError(`Dieser Lohn ist schon bar ausgezahlt (Kassenbuch Nr. ${schon.nummer}).`);
    const zeile = await bucheKassenArt(tx, books, {
      kind: "lohn",
      date,
      amount: -abrechnung.betrag,
      text: `Lohn ${monatsname(abrechnung.jahr, abrechnung.monat)} ${abrechnung.name}`,
    });
    await assertNeverNegative(tx, date, 0);
    await tx.insert(tabelle).values({ payslipId, cashEntryId: zeile.id });
    return { cashEntryId: zeile.id, nummer: zeile.number, datum: date, betrag: abrechnung.betrag };
  });
}

/** Die Abrechnung, gesperrt gegen ein gleichzeitiges Storno */
async function auszuzahlen(tx: Tx, payslipId: string) {
  const p = schema.payslips;
  const [zeile] = await tx
    .select({ jahr: p.year, monat: p.month, betrag: p.auszahlung, lockedAt: p.lockedAt, mitarbeiter: p.mitarbeiter })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.id, payslipId), isNull(schema.payslipCancellations.id)))
    .for("update", { of: p });
  if (!zeile?.lockedAt || zeile.betrag <= 0) throw new CashError("Zu dieser Abrechnung ist nichts auszuzahlen.");
  return { ...zeile, name: `${zeile.mitarbeiter.vorname} ${zeile.mitarbeiter.nachname}` };
}

/** Quittung zur Barzahlung als PDF, bei jedem Abruf neu erstellt; null ohne gültige Barzahlung */
export async function lohnquittungDatei(payslipId: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const bar = (await lohnBarzahlungen([payslipId])).get(payslipId);
  if (!bar) return null;
  const p = schema.payslips;
  const [zeile] = await db.select({ jahr: p.year, monat: p.month, mitarbeiter: p.mitarbeiter }).from(p).where(eq(p.id, payslipId));
  const { name, strasse, plz, ort } = await loadCompany();
  const mitarbeiter = `${zeile!.mitarbeiter.vorname} ${zeile!.mitarbeiter.nachname}`;
  const pdf = buildLohnquittungPdf({
    firma: { name, strasse, plz, ort },
    mitarbeiter,
    jahr: zeile!.jahr,
    monat: zeile!.monat,
    betrag: bar.betrag,
    datum: bar.datum,
    kassenNummer: bar.nummer,
  });
  return {
    pdf,
    filename: companyFilename(`Quittung-Lohn-${monatsname(zeile!.jahr, zeile!.monat).replace(" ", "-")}-${mitarbeiter.replace(/\s+/g, "-")}`, name, "pdf"),
  };
}
