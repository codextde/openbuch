import { and, desc, eq, gte, lt, type SQL, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { openbuchAnmeldungen } from "../../db/openbuch/protokoll.ts";
import type { ProtokollFilter } from "./protokoll.ts";

export interface Anmeldung {
  id: number;
  am: Date;
  person: string;
  art: string;
  /** Leer bei älteren Anmeldungen und ohne Angabe des Browsers */
  geraet: string;
  ip: string | null;
}

export const ANMELDUNGEN_MAX = 200;

const { userLogins, user } = schema;
const berlin = (tag: string, dazu = 0): SQL => sql`((${tag}::date + ${dazu}::int)::timestamp at time zone 'Europe/Berlin')`;

/** Die letzten Anmeldungen, neueste zuerst; mit `person` nur ihre */
export async function anmeldungen({ person, von, bis }: Pick<ProtokollFilter, "person" | "von" | "bis">, max = ANMELDUNGEN_MAX): Promise<Anmeldung[]> {
  const rows = await db
    .select({ id: userLogins.id, am: userLogins.at, art: userLogins.method, name: user.name, geraet: openbuchAnmeldungen.geraet, ip: openbuchAnmeldungen.ip })
    .from(userLogins)
    .leftJoin(user, eq(user.id, userLogins.userId))
    .leftJoin(openbuchAnmeldungen, eq(openbuchAnmeldungen.id, userLogins.id))
    .where(
      and(
        person ? eq(userLogins.userId, person) : undefined,
        von ? gte(userLogins.at, berlin(von)) : undefined,
        bis ? lt(userLogins.at, berlin(bis, 1)) : undefined,
      ),
    )
    .orderBy(desc(userLogins.at), desc(userLogins.id))
    .limit(max);
  return rows.map(({ name, geraet, ...rest }) => ({ ...rest, person: name ?? "Entfernter Zugang", geraet: geraet ?? "" }));
}
