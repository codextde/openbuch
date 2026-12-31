import { germanDay } from "@haben/core";
import { and, asc, inArray, isNull } from "drizzle-orm";
import { rechteLesen } from "../../../openbuch/rechte/bereiche.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { openbuchRechte } from "../../db/openbuch/rechte.ts";
import { type Betrachter, betrachter } from "../../rechte/betrachter.ts";
import { verbundeneZugaenge } from "../lohn/index.ts";

/** Was andere von einem Zugang sehen, etwa in der Auswahl der Zuständigen */
export interface Zugang {
  id: string;
  name: string;
}

/** Ein Zugang mit dem, was er sehen darf; so nur auf dem Server */
export type Person = Zugang & Betrachter & { hatRechte: boolean };

const { user } = schema;

/** Inhaber und Mitarbeiter, die sich anmelden können und etwas dürfen, und sei es nur die eigenen Unterlagen: Sie erfahren, was sie angeht */
export async function empfaenger(q: Db | Tx = db): Promise<Person[]> {
  const zugaenge = await q
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(and(inArray(user.role, ["inhaber", "mitarbeiter"]), isNull(user.lockedAt)))
    .orderBy(asc(user.name), asc(user.id));
  const mitarbeiter = zugaenge.filter(({ role }) => role === "mitarbeiter").map(({ id }) => id);
  const zeilen = mitarbeiter.length > 0 ? await q.select().from(openbuchRechte).where(inArray(openbuchRechte.userId, mitarbeiter)) : [];
  const verbunden = new Set((await verbundeneZugaenge(germanDay(new Date()), q)).map(({ userId }) => userId));
  return zugaenge.flatMap(({ id, name, role }) => {
    const unterlagen = verbunden.has(id);
    if (role === "inhaber") return [{ name, hatRechte: true, ...betrachter({ id, role, unterlagen }) }];
    const rechte = rechteLesen("mitarbeiter", Object.fromEntries(zeilen.filter(({ userId }) => userId === id).map(({ bereich, stufe }) => [bereich, stufe])));
    const person = { name, hatRechte: Object.keys(rechte).length > 0, ...betrachter({ id, role: "mitarbeiter", rechte, unterlagen }) };
    return person.hatRechte || unterlagen ? [person] : [];
  });
}

/** Die mit mindestens einem Recht: Sie bekommen Aufgaben */
export const personen = async (q: Db | Tx = db): Promise<Person[]> => (await empfaenger(q)).filter(({ hatRechte }) => hatRechte);

/** Ein Zugang, dem ein Lauf etwas schickt; null, wenn er inzwischen gesperrt ist oder nichts mehr darf */
export const personZu = async (userId: string): Promise<Person | null> => (await empfaenger()).find(({ id }) => id === userId) ?? null;
