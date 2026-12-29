import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

/** Ein Zugang, der Aufgaben bekommen und benachrichtigt werden kann */
export interface Person {
  id: string;
  name: string;
}

const { user } = schema;

/** Alle, die sich anmelden können und Aufgaben, Kontakte und Umsätze sehen */
export async function personen(q: Db | Tx = db): Promise<Person[]> {
  return q
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(and(eq(user.role, "inhaber"), isNull(user.lockedAt)))
    .orderBy(asc(user.name), asc(user.id));
}
