import { type Cents, formatEuro, type Kontenrahmen, LOHN_KONTEN, type LohnZahlstand, monatsname } from "@haben/core";
import { buildLohnquittungPdf, companyFilename } from "@haben/dokumente";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { lohnBarzahlungen as tabelle } from "../../db/openbuch/lohn-zahlungen.ts";
import { openBooks } from "../buchhaltung/index.ts";
import {
  bezahltText,
  gebuchteAbrechnungen,
  ladeLohnZahlstaende,
  lohnverbindlichkeitSaldo,
  sperreLohnzahlung,
  ueberzahlteLoehne,
  zahlbetrag,
} from "../lohn/index.ts";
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
  /** Abrechnung, zu der sie gebucht ist; nach einem Storno die stornierte */
  payslipId: string;
}

/**
 * Je Abrechnung die Barzahlungen an die Person für den Monat, die im Kassenbuch noch gelten, auch zu einer seither stornierten
 * Abrechnung: Ein Storno des Lohns holt das Geld nicht zurück
 */
export async function lohnBarzahlungen(payslipIds: string[], q: Db | Tx = db): Promise<Map<string, LohnBarzahlung[]>> {
  const bar = new Map<string, LohnBarzahlung[]>();
  if (payslipIds.length === 0) return bar;
  const c = schema.cashEntries;
  const p = schema.payslips;
  const bezahlt = alias(p, "bezahlt");
  const zeilen = await q
    .select({ fuer: p.id, payslipId: tabelle.payslipId, cashEntryId: c.id, nummer: c.number, datum: c.date, amount: c.amount })
    .from(p)
    .innerJoin(bezahlt, and(eq(bezahlt.employeeId, p.employeeId), eq(bezahlt.year, p.year), eq(bezahlt.month, p.month)))
    .innerJoin(tabelle, eq(tabelle.payslipId, bezahlt.id))
    .innerJoin(c, eq(c.id, tabelle.cashEntryId))
    .where(and(inArray(p.id, payslipIds), sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`))
    .orderBy(asc(c.number));
  for (const { fuer, amount, ...z } of zeilen) bar.set(fuer, [...(bar.get(fuer) ?? []), { ...z, betrag: -amount }]);
  return bar;
}

/** Warum der Betrag nicht mehr auszuzahlen ist: Auf dem Verbindlichkeitskonto steht weniger offen. Was andere zu viel haben, zählt nicht dagegen */
export async function mehrAlsOffen(q: Db | Tx, betrag: Cents, kontenrahmen: Kontenrahmen, staende: ReadonlyMap<string, LohnZahlstand>): Promise<string | null> {
  const konto = LOHN_KONTEN[kontenrahmen].verbLohn;
  const offen = Math.max((await lohnverbindlichkeitSaldo(q, konto, kontenrahmen)) + (await ueberzahlteLoehne(q, staende)), 0);
  if (betrag <= offen) return null;
  return `Laut Buchhaltung sind auf Konto ${konto} nur noch ${formatEuro(offen)} Lohn offen, nicht ${formatEuro(betrag)}. Prüf, ob schon bezahlt ist.`;
}

/** `trotzdem`: Dass es schon eine Überweisung gibt, stand dabei */
export const lohnBarSchema = z.object({ payslipId: z.uuid(), date: z.iso.date(), trotzdem: z.boolean().optional() });

/** Bucht die Auszahlung aus der Kasse; `today` begrenzt den Tag, `vorher` prüft in derselben Transaktion */
export function zahleLohnBar(actor: string, input: z.input<typeof lohnBarSchema>, today: string, vorher?: (tx: Tx) => Promise<void>): Promise<LohnBarzahlung> {
  const { payslipId, date } = lohnBarSchema.parse(input);
  if (date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    await vorher?.(tx);
    await lockCash(tx);
    await sperreLohnzahlung(tx);
    const abrechnung = await auszuzahlen(tx, payslipId);
    const books = await openBooks(tx);
    if (!(await gebuchteAbrechnungen([payslipId], tx, books.kontenrahmen)).has(payslipId))
      throw new CashError("Die Abrechnung ist noch nicht gebucht. Buche sie zuerst, sonst fehlt die Verbindlichkeit zur Auszahlung.");
    const staende = await ladeLohnZahlstaende(tx);
    const stand = staende.get(payslipId)!;
    const betrag = zahlbetrag(stand);
    if (betrag === null) throw new CashError(await schonBezahlt(tx, payslipId, stand));
    const zuViel = await mehrAlsOffen(tx, betrag, books.kontenrahmen, staende);
    if (zuViel) throw new CashError(zuViel);
    const zeile = await bucheKassenArt(tx, books, {
      kind: "lohn",
      date,
      amount: -betrag,
      // Ohne Namen: Das Kassenbuch sieht auch, wer das Recht „Lohn“ nicht hat; Person und Nummer stehen an der Abrechnung
      text: `Lohn ${monatsname(abrechnung.jahr, abrechnung.monat)}`,
    });
    await assertNeverNegative(tx, date, 0);
    await tx.insert(tabelle).values({ payslipId, cashEntryId: zeile.id });
    return { payslipId, cashEntryId: zeile.id, nummer: zeile.number, datum: date, betrag };
  });
}

async function schonBezahlt(tx: Tx, payslipId: string, stand: LohnZahlstand): Promise<string> {
  const letzte = (await lohnBarzahlungen([payslipId], tx)).get(payslipId)?.at(-1);
  return letzte ? `Dieser Lohn ist schon bar ausgezahlt (Kassenbuch Nr. ${letzte.nummer}).` : bezahltText(stand);
}

/** Die Abrechnung, gesperrt gegen ein gleichzeitiges Storno */
async function auszuzahlen(tx: Tx, payslipId: string) {
  const p = schema.payslips;
  const [zeile] = await tx
    .select({ jahr: p.year, monat: p.month, lockedAt: p.lockedAt })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.id, payslipId), isNull(schema.payslipCancellations.id)))
    .for("update", { of: p });
  if (!zeile?.lockedAt) throw new CashError("Zu dieser Abrechnung ist nichts auszuzahlen.");
  return zeile;
}

/** Quittung zur Barzahlung als PDF, bei jedem Abruf neu erstellt; null ohne gültige Barzahlung */
export async function lohnquittungDatei(payslipId: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const bar = (await lohnBarzahlungen([payslipId])).get(payslipId)?.find((b) => b.payslipId === payslipId);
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
