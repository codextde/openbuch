import { aktuelleFirma, HAUPT_NR } from "./kontext.ts";

/**
 * Die Datenbank der gerade gewählten Firma. Jeder Zugriff fragt neu, eine einmal begonnene Abfrage oder Transaktion bleibt in
 * ihrer Datenbank. `neu` öffnet die Verbindungen einer weiteren Firma beim ersten Zugriff.
 */
export function jeDatenbank<T extends object>(haupt: T, neu: (nr: number) => T): T {
  const andere = new Map<number, T>();
  const aktuell = (): T => {
    const { nr } = aktuelleFirma();
    if (nr === HAUPT_NR) return haupt;
    const offen = andere.get(nr) ?? neu(nr);
    andere.set(nr, offen);
    return offen;
  };
  return new Proxy(haupt, {
    get(_haupt, name) {
      const ziel = aktuell();
      const wert: unknown = Reflect.get(ziel, name);
      // Der Client selbst ist eine Funktion mit eigenen Eigenschaften, gebunden gingen sie verloren
      return typeof wert === "function" && name !== "$client" ? wert.bind(ziel) : wert;
    },
  });
}
