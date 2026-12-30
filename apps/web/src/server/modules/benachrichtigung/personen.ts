import { and, asc, inArray, isNull } from "drizzle-orm";
import { rechteLesen } from "../../../openbuch/rechte/bereiche.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { openbuchRechte } from "../../db/openbuch/rechte.ts";
import { type Betrachter, betrachter } from "../../rechte/betrachter.ts";

/** Was andere von einem Zugang sehen, etwa in der Auswahl der Zuständigen */
export interface Zugang {
  id: string;
  name: string;
}

/** Ein Zugang mit dem, was er sehen darf; so nur auf dem Server */
export type Person = Zugang & Betrachter;

const { user } = schema;

/** Inhaber und Mitarbeiter mit mindestens einem Recht, die sich anmelden können: Sie bekommen Aufgaben und Benachrichtigungen */
export async function personen(q: Db | Tx = db): Promise<Person[]> {
  const zugaenge = await q
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(and(inArray(user.role, ["inhaber", "mitarbeiter"]), isNull(user.lockedAt)))
    .orderBy(asc(user.name), asc(user.id));
  const mitarbeiter = zugaenge.filter(({ role }) => role === "mitarbeiter").map(({ id }) => id);
  const zeilen = mitarbeiter.length > 0 ? await q.select().from(openbuchRechte).where(inArray(openbuchRechte.userId, mitarbeiter)) : [];
  return zugaenge.flatMap(({ id, name, role }) => {
    if (role === "inhaber") return [{ name, ...betrachter({ id, role }) }];
    const rechte = rechteLesen("mitarbeiter", Object.fromEntries(zeilen.filter(({ userId }) => userId === id).map(({ bereich, stufe }) => [bereich, stufe])));
    return Object.keys(rechte).length > 0 ? [{ name, ...betrachter({ id, role: "mitarbeiter", rechte }) }] : [];
  });
}

/** Ein Zugang, dem ein Lauf etwas schickt; null, wenn er inzwischen gesperrt ist oder nichts mehr darf */
export const personZu = async (userId: string): Promise<Person | null> => (await personen()).find(({ id }) => id === userId) ?? null;
