import { count, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkasseAusfaelle, ladenkasseAusfallEnden, ladenkasseBons, ladenkasseTse } from "../../db/openbuch/ladenkasse.ts";

/** Ein Ausfall der TSE mit Zeiten und Grund, wie ihn der AEAO zu § 146a (Nr. 1.14) dokumentiert haben will */
export interface Ausfall {
  id: string;
  tse: string;
  beginn: Date;
  ende: Date | null;
  grund: string;
  /** Belege, die in dieser Zeit ohne Signatur entstanden */
  belege: number;
}

/** Alle Ausfälle, der neueste zuerst */
export const listeAusfaelle = (): Promise<Ausfall[]> =>
  db
    .select({
      id: ladenkasseAusfaelle.id,
      tse: ladenkasseTse.name,
      beginn: ladenkasseAusfaelle.beginn,
      ende: ladenkasseAusfallEnden.ende,
      grund: ladenkasseAusfaelle.grund,
      belege: count(ladenkasseBons.vorgangId),
    })
    .from(ladenkasseAusfaelle)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkasseAusfaelle.tseId))
    .leftJoin(ladenkasseAusfallEnden, eq(ladenkasseAusfallEnden.ausfallId, ladenkasseAusfaelle.id))
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.ausfallId, ladenkasseAusfaelle.id))
    .groupBy(ladenkasseAusfaelle.id, ladenkasseTse.name, ladenkasseAusfallEnden.ende)
    .orderBy(desc(ladenkasseAusfaelle.beginn));
