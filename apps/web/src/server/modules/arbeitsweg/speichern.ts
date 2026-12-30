import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { arbeitswege } from "../../db/openbuch/arbeitsweg.ts";
import { type FahrzeugWahl, type WegeEingabe, wegeSchema } from "./eingabe.ts";
import { ArbeitswegError } from "./fehler.ts";
import { wegeFahrzeuge, type WegeFahrzeug } from "./fahrzeuge.ts";
import { buchungDesFahrzeugs, monateDesFahrzeugs, verweisAuf } from "./lesen.ts";

/** Eintragen, Buchen und Stornieren laufen nacheinander, damit zu einer Buchung genau die gezeigten Monate gehören */
export const sperreWege = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.arbeitswege'))`);

export async function fahrzeugImJahr(tx: Tx, wahl: FahrzeugWahl, jahr: number): Promise<WegeFahrzeug> {
  const fahrzeug = (await wegeFahrzeuge(jahr, tx)).find((f) => f.art === wahl.art && f.id === wahl.id);
  if (!fahrzeug) throw new ArbeitswegError(`Das Fahrzeug gehört ${jahr} nicht zum Betrieb. Lade die Seite neu.`);
  if (await buchungDesFahrzeugs(tx, wahl, jahr))
    throw new ArbeitswegError(`Die Wege ${jahr} sind für „${fahrzeug.name}“ schon gebucht. Storniere sie, um etwas zu ändern.`);
  return fahrzeug;
}

/** Ersetzt Strecke und Tage des Jahres; geschrieben wird nur, was sich ändert */
export async function wegeSpeichern(actor: string, eingabe: WegeEingabe): Promise<void> {
  const { fahrzeug: wahl, jahr, monate } = wegeSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    await sperreWege(tx);
    const fahrzeug = await fahrzeugImJahr(tx, wahl, jahr);
    if (monate.some((m) => m.tage > 0 && !fahrzeug.monate.includes(m.monat)))
      throw new ArbeitswegError(`„${fahrzeug.name}“ gehört nicht in jedem dieser Monate zum Betrieb.`);
    const verweis = verweisAuf(wahl);
    const diesesFahrzeug = and(...Object.entries(verweis).map(([feld, id]) => gleich(arbeitswege[feld as keyof typeof verweis], id)));
    const tag = (monat: number) => `${jahr}-${String(monat).padStart(2, "0")}-01`;
    const alt = new Map((await monateDesFahrzeugs(tx, wahl, jahr)).map((m) => [m.monat, m]));
    const neu = monate.filter((m) => m.km > 0);
    const weg = [...alt.keys()].filter((monat) => !neu.some((m) => m.monat === monat));
    if (weg.length > 0) await tx.delete(arbeitswege).where(and(diesesFahrzeug, inArray(arbeitswege.monat, weg.map(tag))));
    for (const { monat, km, tage } of neu) {
      const vorher = alt.get(monat);
      if (!vorher) await tx.insert(arbeitswege).values({ ...verweis, monat: tag(monat), km, tage });
      else if (vorher.km !== km || vorher.tage !== tage)
        await tx
          .update(arbeitswege)
          .set({ km, tage, updatedAt: new Date() })
          .where(and(diesesFahrzeug, eq(arbeitswege.monat, tag(monat))));
    }
  });
}

const gleich = (spalte: (typeof arbeitswege)["assetId" | "leasedVehicleId" | "vehicleId"], id: string | null) =>
  id === null ? isNull(spalte) : eq(spalte, id);
