/*
 * Was sich dieser Browser oder dieser Tab merkt. Mit gesperrten Websitedaten wirft schon der Zugriff auf window.localStorage, bei
 * vollem Speicher das Schreiben. Beides hält die App nicht auf: Der Wert gilt dann bis zum Neuladen.
 */
export function merkspeicher(speicher: () => Storage) {
  const ersatz = new Map<string, string>();
  return {
    lies(name: string): string | null {
      const wert = ersatz.get(name);
      if (wert !== undefined) return wert;
      try {
        return speicher().getItem(name);
      } catch {
        return null;
      }
    },
    merke(name: string, wert: string): void {
      try {
        speicher().setItem(name, wert);
        ersatz.delete(name);
      } catch {
        ersatz.set(name, wert);
      }
    },
    vergiss(name: string): void {
      ersatz.delete(name);
      try {
        speicher().removeItem(name);
      } catch {
        // Gesperrt: Dort steht auch nichts
      }
    },
    namen(): string[] {
      try {
        return [...new Set([...ersatz.keys(), ...Object.keys(speicher())])];
      } catch {
        return [...ersatz.keys()];
      }
    },
  };
}

export const browserspeicher = merkspeicher(() => localStorage);
export const tabspeicher = merkspeicher(() => sessionStorage);
