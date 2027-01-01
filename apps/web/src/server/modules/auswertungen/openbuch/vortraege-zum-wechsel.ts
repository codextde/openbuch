import { type Cents, type Kontenrahmen, vortragszielProblem, wirtschaftsjahrZu } from "@haben/core";
import { desc, eq } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import { kontenrahmenVortraege } from "../../../db/openbuch/kontenrahmen.ts";
import { UserError } from "../../../errors.ts";
import { accountName, saldenvortraege } from "../../buchhaltung/index.ts";
import { ladeKontoUebersetzung } from "../../eigene-konten/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { andererRahmen } from "../eigene-konten-uebertragen.ts";

/*
 * Bestände einer Bilanz beim Wechsel des Kontenrahmens: Jedes Konto mit einem Saldo bekommt genau ein neues, damit das neue Jahr mit der
 * Schlussbilanz des alten beginnt. Die Zuordnung steht danach in openbuch_kontenrahmen_vortraege, gebucht wird dafür nichts.
 */

export interface VortragZumWechsel {
  konto: string;
  name: string;
  /** Soll − Haben */
  saldo: Cents;
  /** Konto gleicher Rolle im neuen Rahmen; null = du wählst eines */
  neu: string | null;
  neuName: string;
}

export interface VortraegeZumWechsel {
  von: Kontenrahmen;
  /** Erster Tag des Wirtschaftsjahres, das im neuen Rahmen gebucht wird */
  ab: string;
  zeilen: VortragZumWechsel[];
}

/** Bestände vor dem laufenden Wirtschaftsjahr; leer bei EÜR, ohne Buchung und auf dem Rückweg in den Rahmen der letzten Buchung */
export async function vortraegeZumWechsel(q: Db | Tx, today: string): Promise<VortraegeZumWechsel> {
  const company = await loadCompany(q);
  const { kontenrahmen: von } = company;
  const nach = andererRahmen(von);
  const ab = wirtschaftsjahrZu(today, wirtschaftsjahrEinstellung(company)).von;
  const e = schema.journalEntries;
  const [letzte] = await q.select({ kontenrahmen: e.kontenrahmen }).from(e).orderBy(desc(e.date)).limit(1);
  if (letzte?.kontenrahmen !== von) return { von, ab, zeilen: [] };
  const uebersetze = await ladeKontoUebersetzung(von, nach, q);
  const { balances } = await saldenvortraege(ab, q);
  const zeilen = [...balances].map(([konto, saldo]) => {
    const neu = uebersetze(konto);
    return { konto, name: accountName(von, konto), saldo, neu, neuName: neu ? accountName(nach, neu) : "" };
  });
  return { von, ab, zeilen: zeilen.sort((a, b) => a.konto.localeCompare(b.konto)) };
}

/** Hält die neuen Konten der Bestände fest, nach dem Wechsel und den eigenen Konten; `ziele` je altem Konto, wo es keins gleicher Rolle gibt */
export async function haltVortraegeFest(
  tx: Tx,
  actor: string,
  { von, ab, zeilen }: VortraegeZumWechsel,
  ziele: Readonly<Record<string, string>> = {},
): Promise<void> {
  const nach = andererRahmen(von);
  const v = kontenrahmenVortraege;
  // Hin und zurück, bevor im neuen Jahr etwas gebucht ist: Die Zuordnung des früheren Versuchs gilt nicht mehr
  await tx.delete(v).where(eq(v.ab, ab));
  if (zeilen.length === 0) return;
  const uebersetze = await ladeKontoUebersetzung(von, nach, tx);
  const zuordnung = zeilen.map(({ konto, name, saldo }) => {
    const neuesKonto = uebersetze(konto) ?? ziele[konto];
    if (!neuesKonto)
      throw new UserError(
        `Für den Bestand auf Konto ${`${konto} ${name}`.trim()} gibt es im ${nach} kein eindeutiges Konto. Wähle es unter Buchhaltung › Kontenplan › Kontenrahmen wechseln.`,
      );
    const problem = vortragszielProblem(von, konto, nach, neuesKonto);
    if (problem) throw new UserError(problem);
    return { ab, von, konto, neuesKonto, saldo, createdBy: actor };
  });
  if (zuordnung.reduce((summe, { saldo }) => summe + saldo, 0) !== 0)
    throw new UserError("Die Bestände ergeben zusammen nicht null; so lässt sich nicht wechseln.");
  await tx.insert(v).values(zuordnung);
}
