import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { bankabruf } from "../../../db/openbuch/benachrichtigung.ts";
import type { Abruftakt } from "../../../../lib/abruftakt.ts";

const STUNDE = 60 * 60 * 1000;

/**
 * Mindestabstand zweier Abrufe von selbst. Ohne den Nutzer gibt die Bank Umsätze höchstens viermal in 24 Stunden heraus
 * (Art. 36 Abs. 5 Buchst. b der Delegierten Verordnung (EU) 2018/389); darunter bleibt etwas Luft, weil der Zeitplan stündlich läuft.
 */
const ABSTAND: Record<Abruftakt, number> = { 1: 20 * STUNDE, 2: 11 * STUNDE, 4: 6 * STUNDE };

export async function ladeAbruftakt(): Promise<Abruftakt> {
  const [zeile] = await db.select({ jeTag: bankabruf.jeTag }).from(bankabruf);
  return zeile?.jeTag ?? 1;
}

export const abrufAbstandMs = async (): Promise<number> => ABSTAND[await ladeAbruftakt()];

export async function speichereAbruftakt(actor: string, jeTag: Abruftakt): Promise<void> {
  await withActor(actor, (tx) => tx.insert(bankabruf).values({ id: 1, jeTag }).onConflictDoUpdate({ target: bankabruf.id, set: { jeTag } }));
}
