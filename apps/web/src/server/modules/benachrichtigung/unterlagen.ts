import type { Tx } from "../../db/index.ts";
import { neueUnterlagen } from "../lohn/index.ts";
import { benachrichtige } from "./melden.ts";
import type { Person } from "./personen.ts";

/** So lange holt ein Lauf nach, etwa weil der Server aus war */
const NACHHOLEN_MS = 3 * 24 * 60 * 60_000;

/**
 * Neues unter „Meine Unterlagen“: ein Hinweis mit Link, ohne Monat, Art oder Betrag, denn er geht auch per E-Mail hinaus. Mehreres
 * seit dem letzten Lauf steht in einem. Wer den Lohn selbst bearbeitet, weiß es schon.
 */
export async function meldeUnterlagen(tx: Tx, alle: readonly Person[], jetzt: Date): Promise<void> {
  const neue = await neueUnterlagen(new Date(jetzt.getTime() - NACHHOLEN_MS), tx);
  for (const { id } of alle.filter((person) => person.unterlagen && !person.bearbeitet("lohn"))) {
    const letzte = neue.findLast(({ userId }) => userId === id);
    if (!letzte) continue;
    await benachrichtige(tx, [id], {
      art: "unterlagen",
      schluessel: `unterlagen:${letzte.id}`,
      titel: "Neues unter „Meine Unterlagen“",
      text: "Melde dich an, um es zu sehen und herunterzuladen.",
      pfad: "/meine-unterlagen",
    });
  }
}
