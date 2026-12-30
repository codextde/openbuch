/*
 * Mit der zweiten Firma ziehen die Zugänge in die Zentrale (aufteilen.ts). Ein neuer Passkey oder ein neues Passwort genau dann wartete
 * auf die gesperrte Tabelle und stünde danach in einer Datenbank, in der niemand mehr nachsieht. Deshalb hält der Eingang (anfrage.ts)
 * so lange jede Anfrage an, die etwas ändert; sie läuft danach weiter, schon in der Zentrale. Lesen geht die ganze Zeit.
 */

/** Ein langer Upload hält den Umzug nicht auf; unter der Antwortfrist von db/migrate.ts */
const LAUFENDE_MS = 10_000;

interface Umzug {
  laufend: Set<Promise<unknown>>;
  /** Gesetzt, solange niemand etwas ändern darf */
  halt: { ende: Promise<void>; beenden: () => void } | null;
}

/** Prozessweit wie der Stand in kontext.ts */
const UMZUG = Symbol.for("openbuch.firmen.umzug");
const prozessweit = globalThis as { [UMZUG]?: Umzug };
prozessweit[UMZUG] ??= { laufend: new Set(), halt: null };
const stand = prozessweit[UMZUG];

function halt(): Umzug["halt"] {
  const schranke = new AbortController();
  return { ende: new Promise((fertig) => schranke.signal.addEventListener("abort", () => fertig(), { once: true })), beenden: () => schranke.abort() };
}

export async function umzugAbwarten(): Promise<void> {
  while (stand.halt) await stand.halt.ende;
}

/** Zählt mit, bis die Antwort steht; ohne `await` zwischen umzugAbwarten und hier, sonst übersähe sie ein Umzug */
export function alsAenderung<T>(work: () => Promise<T>): Promise<T> {
  const lauf = work().finally(() => stand.laufend.delete(lauf));
  stand.laufend.add(lauf);
  return lauf;
}

export async function aenderungenAnhalten(): Promise<void> {
  stand.halt ??= halt();
  const frist = new Promise<void>((fertig) => setTimeout(fertig, LAUFENDE_MS).unref());
  await Promise.race([Promise.allSettled(stand.laufend), frist]);
}

export function aenderungenFreigeben(): void {
  stand.halt?.beenden();
  stand.halt = null;
}
