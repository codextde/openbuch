import { formatPercent, kopiertePlanzeilen, planMonate, type BasisPoints } from "@haben/core";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { planungen } from "../../db/openbuch/planungen.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { planAnlegen, planbareJahre, PlanError, planLadenNachId, sperren } from "./plan-speicher.ts";

/* Mehrere Pläne je Wirtschaftsjahr (AU-059): auflisten, kopieren, umbenennen und wählen, welcher in BWA und Liquiditätsvorschau gilt */

export interface PlanEintrag {
  id: string;
  name: string;
  aktiv: boolean;
}

/** Der aktive zuerst, dann nach Name */
export async function planListe(jahr: number, q: Db | Tx = db): Promise<PlanEintrag[]> {
  const p = planungen;
  return q.select({ id: p.id, name: p.name, aktiv: p.aktiv }).from(p).where(eq(p.fiscalYear, jahr)).orderBy(desc(p.aktiv), asc(p.name));
}

/** Kopiert einen Plan in dasselbe oder ein anderes planbares Jahr, wahlweise mit einer Veränderung für alles, was kein Vertrag ist */
export async function planKopieren(
  actor: string,
  id: string,
  { jahr, name, veraenderung }: { jahr: number; name: string; veraenderung: BasisPoints },
): Promise<{ id: string }> {
  const plan = await planLadenNachId(id);
  if (!plan) throw new PlanError("Diesen Plan gibt es nicht mehr. Lade die Seite neu.");
  const ziel = planbareJahre(await loadCompany(), today()).find((w) => w.jahr === jahr);
  if (!ziel) throw new PlanError("Kopieren geht nur in das letzte, das laufende und das nächste Wirtschaftsjahr.");
  const { basis, verteilung, regler, reglerJeKostenart, monate, zeilen } = plan;
  const vorlage = `Kopie von „${plan.name}“ ${plan.jahr}${veraenderung === 0 ? "" : `, Veränderung ${formatPercent(veraenderung).replace("-", "−")}`}`;
  return planAnlegen(
    actor,
    jahr,
    { basis, verteilung, regler, reglerJeKostenart, zeilen: kopiertePlanzeilen(zeilen, monate, planMonate(ziel), veraenderung) },
    { name, vorlage },
  );
}

export async function planUmbenennen(actor: string, id: string, version: number, name: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const kopf = await sperren(tx, id, version);
    const p = planungen;
    const [gleicher] = await tx
      .select({ id: p.id })
      .from(p)
      .where(and(eq(p.fiscalYear, kopf.fiscalYear), eq(p.name, name), ne(p.id, id)));
    if (gleicher) throw new PlanError(`Für dieses Wirtschaftsjahr gibt es schon einen Plan „${name}“. Nimm einen anderen Namen.`);
    await tx.update(p).set({ name }).where(eq(p.id, id));
  });
}

/** Setzt diesen Plan aktiv und den bisherigen des Jahres nicht mehr */
export async function planAktivieren(actor: string, id: string, version: number): Promise<void> {
  await withActor(actor, async (tx) => {
    const p = planungen;
    const { fiscalYear } = await sperren(tx, id, version);
    // Erst abgeben, dann nehmen: Je Jahr ist höchstens einer aktiv (business_plans_fiscal_year)
    await tx
      .update(p)
      .set({ aktiv: false })
      .where(and(eq(p.fiscalYear, fiscalYear), p.aktiv, ne(p.id, id)));
    await tx.update(p).set({ aktiv: true }).where(eq(p.id, id));
  });
}
