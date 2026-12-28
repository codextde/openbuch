import basis from "./trigger-inventory.json";
import eigen from "./openbuch-sollbestand.json";

/*
 * Sollbestand der Sperrtrigger mit den Migrationen von OpenBuch. trigger-inventory.json gehört dem Original und
 * beschreibt nur dessen Migrationen; openbuch-sollbestand.json hält die Abweichung davon fest, damit beide Seiten sich
 * ohne große Konflikte zusammenführen lassen. Neu schreiben: bun run db:openbuch-sollbestand
 */
export const LISTEN = ["triggers", "functions", "defaults", "sealedTables"] as const;
export type Liste = (typeof LISTEN)[number];
type Bestand = Pick<typeof basis, Liste>;

/** Woran man einen Eintrag wiedererkennt, wenn sich sein Inhalt ändert */
export function kennung(liste: Liste, eintrag: unknown): string {
  if (typeof eintrag === "string") return eintrag;
  const { table, name, column } = eintrag as { table?: string; name?: string; column?: string };
  if (liste === "functions") return name!;
  return `${table} ${liste === "defaults" ? column : name}`;
}

export type Abweichung = { [L in Liste]: { ohne: string[]; dazu: Bestand[L] } };

export function anwenden<T extends Bestand>(auf: T, abweichung: Abweichung): T {
  const neu = LISTEN.map((liste) => {
    const { ohne, dazu } = abweichung[liste];
    const weg = new Set(ohne);
    return [liste, [...(auf[liste] as unknown[]).filter((eintrag) => !weg.has(kennung(liste, eintrag))), ...(dazu as unknown[])]];
  });
  return { ...auf, ...Object.fromEntries(neu) };
}

export function abweichungVon<T extends Bestand>(von: T, ist: T): Abweichung {
  const paare = LISTEN.map((liste) => {
    const vorher = new Map((von[liste] as unknown[]).map((e) => [kennung(liste, e), JSON.stringify(e)]));
    const nachher = new Map((ist[liste] as unknown[]).map((e) => [kennung(liste, e), JSON.stringify(e)]));
    const ohne = [...vorher].filter(([k, inhalt]) => nachher.get(k) !== inhalt).map(([k]) => k);
    const dazu = (ist[liste] as unknown[]).filter((e) => vorher.get(kennung(liste, e)) !== JSON.stringify(e));
    return [liste, { ohne: ohne.sort(), dazu }];
  });
  return Object.fromEntries(paare) as Abweichung;
}

export const openbuchSollbestand = anwenden(basis, eigen as unknown as Abweichung);
