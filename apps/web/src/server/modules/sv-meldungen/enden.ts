import { asc } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import { lohnEnden } from "../../db/openbuch/sv-meldungen.ts";

export type LohnEndeZeile = typeof lohnEnden.$inferSelect;

/** Warum und wann der Lohn hier endet; geschrieben wird in ende.ts */
export const listEnden = (q: Db | Tx = db): Promise<LohnEndeZeile[]> => q.select().from(lohnEnden).orderBy(asc(lohnEnden.tag), asc(lohnEnden.createdAt));
