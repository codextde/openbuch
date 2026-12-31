import { type Cents, type CarCostShare, isZmJahr, kalenderjahrZeitraum, privateUseMonth, privateUseMonths } from "@haben/core";
import { and, eq, isNull } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { listAssets, listLeasedVehicles, validTripLogPosting } from "../buchhaltung/index.ts";
import { listVehicles, tripLog } from "../fahrtenbuch/index.ts";
import type { FahrzeugWahl } from "./eingabe.ts";

/*
 * Betriebliche Fahrzeuge eines Jahres und wie sich ihre Wege bewerten: nach dem Listenpreis, wo die 1-%-Regel gilt, sonst nach den Kosten
 * und Kilometern (§ 4 Abs. 5 Satz 1 Nr. 6 Satz 3 EStG). Wege und private Fahrten folgen im Jahr derselben Methode.
 */

/** Was das Fahrtenbuch für das Jahr schon weiß */
export interface Fahrtenbuchangaben {
  kmWege: number;
  kmGesamt: number;
  /** Tage mit einem Weg zur Betriebsstätte, Januar bis Dezember */
  tage: number[];
  /** Kosten aus dem gebuchten Privatanteil, AfA und Leasing bei Elektro- und Hybridautos nur zu ihrem Teil; null, wenn keiner gebucht ist */
  gesamtkosten: Cents | null;
}

export interface WegeFahrzeug extends FahrzeugWahl {
  name: string;
  /** Entnahme nach der 1-%-Regel; null: Es zählen Kosten und Kilometer */
  entnahme: { jeMonat: Cents; imJahr: Cents } | null;
  /** Monate, in denen das Fahrzeug zum Betrieb gehört */
  monate: number[];
  /** AfA oder Privatnutzung des Jahres ist noch zu buchen */
  offen: boolean;
  fahrtenbuch: Fahrtenbuchangaben | null;
}

const ALLE_MONATE = Array.from({ length: 12 }, (_, i) => i + 1);

export async function wegeFahrzeuge(jahr: number, q: Db | Tx): Promise<WegeFahrzeug[]> {
  const [anlagen, leasing, fahrtenbuecher] = await Promise.all([listAssets(jahr, q), listLeasedVehicles(jahr, q), listVehicles()]);
  const betrieblich = fahrtenbuecher.filter((v) => v.assignment === "betrieblich");
  const ausFahrtenbuch = async (id: string | undefined) => (id ? await fahrtenbuchangaben(id, jahr, q) : null);

  const eigene = anlagen
    .filter((a) => a.kind === "kfz")
    .map(async (a): Promise<WegeFahrzeug> => {
      const use = a.privateUse && a.privateUse.vehicle !== "fahrrad" ? a.privateUse : null;
      return {
        art: "anlage",
        id: a.id,
        name: a.name,
        entnahme: use && { jeMonat: privateUseMonth(use).withdrawal, imJahr: a.privateUseYear?.withdrawal ?? 0 },
        monate: privateUseMonths(a, jahr),
        offen: a.pending,
        fahrtenbuch: use ? null : await ausFahrtenbuch(betrieblich.find((v) => v.assetId === a.id)?.id),
      };
    });
  const geleaste = leasing.map(
    (l): WegeFahrzeug => ({
      art: "leasing",
      id: l.id,
      name: l.name,
      entnahme: { jeMonat: l.privateUseYear.byMonth[0]?.withdrawal ?? 0, imJahr: l.privateUseYear.withdrawal },
      monate: l.privateUseYear.months,
      offen: l.pending,
      fahrtenbuch: null,
    }),
  );
  const uebrige = betrieblich
    .filter((v) => !v.assetId && !v.leasedVehicleId)
    .map(async (v): Promise<WegeFahrzeug | null> => {
      const fahrtenbuch = await fahrtenbuchangaben(v.id, jahr, q);
      return v.archived && fahrtenbuch.kmGesamt === 0
        ? null
        : { art: "fahrtenbuch", id: v.id, name: v.name, entnahme: null, monate: ALLE_MONATE, offen: false, fahrtenbuch };
    });
  const alle = [...(await Promise.all(eigene)), ...geleaste, ...(await Promise.all(uebrige))];
  return alle.filter((f): f is WegeFahrzeug => f !== null && f.monate.length > 0);
}

async function fahrtenbuchangaben(vehicleId: string, jahr: number, q: Db | Tx): Promise<Fahrtenbuchangaben> {
  const { entries, summary } = await tripLog(vehicleId, kalenderjahrZeitraum(jahr), q);
  const tage = new Set(entries.flatMap((e) => (e.kind === "betriebsstaette" && e.reversedOn === null ? [e.startDate] : [])));
  return {
    kmWege: summary.km.betriebsstaette,
    kmGesamt: summary.total,
    tage: ALLE_MONATE.map((m) => [...tage].filter((d) => Number(d.slice(5, 7)) === m).length),
    gesamtkosten: await gebuchteKosten(vehicleId, jahr, q),
  };
}

/** Kosten aus dem Privatanteil nach dem Fahrtenbuch: die des Jahres, sonst die Summe seiner Zeiträume */
async function gebuchteKosten(vehicleId: string, jahr: number, q: Db | Tx): Promise<Cents | null> {
  const p = schema.tripLogPostings;
  const rows = await q
    .select()
    .from(p)
    .where(and(eq(p.vehicleId, vehicleId), eq(p.year, jahr), isNull(p.reversesId), validTripLogPosting()));
  if (rows.length === 0) return null;
  const ganzesJahr = rows.filter(isZmJahr);
  return (ganzesJahr.length > 0 ? ganzesJahr : rows).reduce((s, r) => s + kostenDesZeitraums(r), 0);
}

/** Wie tripLogPrivateUse: laufende Kosten ganz, AfA und Leasingraten zu ihrem Teil (§ 6 Abs. 1 Nr. 4 Satz 3 EStG) */
const kostenDesZeitraums = (r: typeof schema.tripLogPostings.$inferSelect): Cents =>
  r.runningWithVat + r.runningWithoutVat + Math.round(((r.depreciation + r.leasingWithVat + r.leasingWithoutVat) * (r.costShare as CarCostShare)) / 10_000);
