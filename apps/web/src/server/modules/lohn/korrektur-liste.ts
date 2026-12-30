import { kalenderjahr, monatsname } from "@haben/core";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { type KorrekturDifferenz, lohnKorrekturen } from "../../db/openbuch/lohn-steuer.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { berechneMonat, festeAngaben, type Ursache, ueberholte } from "./berechnung.ts";
import { monatText } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { ladeGrundlagen } from "./grundlage.ts";
import { differenz } from "./korrektur.ts";
import { steuerSperre } from "./korrektur-folgen.ts";
import { verrechnet } from "./korrektur-offen.ts";
import { ladeLohndaten } from "./lohndaten.ts";
import { ladeLohnZahlstaende } from "./zahlstand.ts";

/* Festgeschriebene Monate, die heute anders herauskämen, und die bisherigen Korrekturen (docs/lohn-korrektur.md) */

const name = (m: { vorname: string; nachname: string }) => `${m.vorname} ${m.nachname}`;

type Festgeschrieben = typeof schema.payslips.$inferSelect;

/** Gültige festgeschriebene Abrechnungen ab dem Vorjahr; ältere Monate ändert niemand mehr */
async function gueltige(heute: string): Promise<Festgeschrieben[]> {
  const p = schema.payslips;
  const zeilen = await db
    .select({ p })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(gte(p.year, kalenderjahr(heute) - 1), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.year), asc(p.month));
  return zeilen.map((z) => z.p);
}

export interface NeuZuRechnen {
  payslipId: string;
  employeeId: string;
  name: string;
  year: number;
  month: number;
  ursache: Ursache | "vormonat";
  /** Null mit `meldung`, wenn sich der Monat nicht neu rechnen lässt oder die Lohnsteuer nicht mehr zu ändern ist */
  differenz: KorrekturDifferenz | null;
  meldung: string | null;
  gegenpruefen: boolean;
  /** Was von der festgeschriebenen Abrechnung nach allem, was OpenBuch weiß, noch nicht bezahlt ist */
  altOffen: number;
}

/** Die Korrektur eines früheren Monats desselben Jahres nach dem Festschreiben ändert den Stand, mit dem Einmalzahlungen gerechnet sind */
const vormonatKorrigiert = (korrekturen: (typeof lohnKorrekturen.$inferSelect)[], id: string, jahr: number, monat: number): Date | null =>
  korrekturen
    .filter((k) => k.neuPayslipId && k.employeeId === id && k.jahr === jahr && k.monat < monat)
    .reduce<Date | null>((spaeteste, k) => (spaeteste && spaeteste > k.createdAt ? spaeteste : k.createdAt), null);

export async function neuZuRechnen(heute: string): Promise<NeuZuRechnen[]> {
  const [{ bundesland }, payslips, zeilen, korrekturen] = await Promise.all([
    loadCompany(),
    gueltige(heute),
    db.select().from(schema.employees),
    db.select().from(lohnKorrekturen),
  ]);
  if (!bundesland || payslips.length === 0) return [];
  const daten = await ladeLohndaten(
    db,
    zeilen.map((e) => e.id),
  );
  const grundlagen = await ladeGrundlagen(
    db,
    payslips.map((p) => p.id),
  );
  const staende = await ladeLohnZahlstaende();
  const monate = [...new Set(payslips.map((p) => monatText(p.year, p.month)))];
  const liste: NeuZuRechnen[] = [];
  for (const m of monate) {
    const imMonat = payslips.filter((p) => monatText(p.year, p.month) === m);
    const { year, month } = imMonat[0]!;
    const employees = zeilen.filter((e) => imMonat.some((p) => p.employeeId === e.id)).map((e) => daten.imMonat(e, year, month));
    const vormonat = (id: string) => vormonatKorrigiert(korrekturen, id, year, month);
    const geaendertAm = (id: string) => {
      const zeiten = [daten.geaendertAm(id, year, month), vormonat(id)].filter((t) => t !== null);
      return zeiten.length === 0 ? null : new Date(Math.max(...zeiten.map(Number)));
    };
    const ids = await ueberholte(
      imMonat.map((p) => ({ ...p, storno: null })),
      employees,
      bundesland,
      geaendertAm,
    );
    for (const p of imMonat) {
      const ursache = ids.get(p.id);
      if (!ursache) continue;
      const e = employees.find((x) => x.id === p.employeeId)!;
      const r = await berechneMonat(db, e, year, month, bundesland, festeAngaben(p, e, grundlagen.get(p.id)));
      const d = r.ok ? differenz(p, { ...r, svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber }) : null;
      const gelassen = korrekturen.findLast((k) => k.altPayslipId === p.id && !k.neuPayslipId);
      if (d && gelassen && Object.entries(d).every(([k, n]) => gelassen.differenz[k as keyof KorrekturDifferenz] === n)) continue;
      const datenAlt = (daten.geaendertAm(p.employeeId, year, month) ?? p.lockedAt!) <= p.lockedAt!;
      liste.push({
        payslipId: p.id,
        employeeId: p.employeeId,
        name: name(e),
        year,
        month,
        ursache: ursache === "daten" && datenAlt ? "vormonat" : ursache,
        differenz: d,
        meldung: r.ok ? await steuerSperre(db, p, r, heute) : r.meldung,
        gegenpruefen: r.ok && r.gegenpruefen,
        altOffen: staende.get(p.id)?.offen ?? 0,
      });
    }
  }
  return liste;
}

export interface KorrekturZeile {
  id: string;
  name: string;
  monat: string;
  altPayslipId: string;
  neuPayslipId: string | null;
  grund: string;
  datum: string;
  differenz: KorrekturDifferenz;
  verrechnung: (typeof lohnKorrekturen.$inferSelect)["verrechnung"];
  /** Monate, deren Abrechnung den Unterschied enthält, und was noch offen ist */
  verrechnetIn: string[];
  offen: number;
  /** Getrennt ausgeglichen: was für den Monat noch zu überweisen oder (negativ) von der Person zurückzuzahlen ist; null nach der nächsten Korrektur */
  zuZahlen: number | null;
}

export async function korrekturen(): Promise<KorrekturZeile[]> {
  const zeilen = await db
    .select({ k: lohnKorrekturen, m: { vorname: schema.employees.vorname, nachname: schema.employees.nachname } })
    .from(lohnKorrekturen)
    .innerJoin(schema.employees, eq(schema.employees.id, lohnKorrekturen.employeeId))
    .orderBy(desc(lohnKorrekturen.createdAt));
  const personen = [...new Set(zeilen.map((z) => z.k.employeeId))];
  const schon = new Map(await Promise.all(personen.map(async (id) => [id, await verrechnet(db, id)] as const)));
  const staende = await ladeLohnZahlstaende();
  return zeilen.map(({ k, m }) => {
    const stand = k.neuPayslipId ? staende.get(k.neuPayslipId) : undefined;
    const v = schon.get(k.employeeId)?.get(k.id);
    return {
      id: k.id,
      name: name(m),
      monat: monatsname(k.jahr, k.monat),
      altPayslipId: k.altPayslipId,
      neuPayslipId: k.neuPayslipId,
      grund: k.grund,
      datum: k.datum,
      differenz: k.differenz,
      verrechnung: k.verrechnung,
      verrechnetIn: v?.monate ?? [],
      offen: k.verrechnung === "naechster_lohn" ? k.differenz.auszahlung - (v?.betrag ?? 0) : 0,
      zuZahlen: stand ? stand.offen - stand.ueberzahlt : null,
    };
  });
}

export const belassenSchema = z.object({
  ids: z.array(z.uuid()).min(1, "Wähl mindestens einen Monat aus.").max(200),
  grund: z.string().trim().min(1, "Schreib dazu, warum der Monat so bleibt.").max(500),
});

/** Lässt Monate bewusst, wie sie sind; sie erscheinen erst wieder, wenn sich der Unterschied noch einmal ändert */
export async function belassen(actor: string, input: z.input<typeof belassenSchema>, heute: string): Promise<void> {
  const { ids, grund } = belassenSchema.parse(input);
  const offen = (await neuZuRechnen(heute)).filter((n) => ids.includes(n.payslipId));
  if (offen.length === 0) throw new LohnError("Diese Monate sind nicht mehr offen.");
  await withActor(actor, async (tx) => {
    const p = schema.payslips;
    await tx.select({ id: p.id }).from(p).where(inArray(p.id, ids)).for("update");
    await tx.insert(lohnKorrekturen).values(
      offen
        .filter((n) => n.differenz !== null)
        .map((n) => ({
          employeeId: n.employeeId,
          jahr: n.year,
          monat: n.month,
          altPayslipId: n.payslipId,
          grund,
          differenz: n.differenz!,
          datum: heute,
        })),
    );
  });
}
