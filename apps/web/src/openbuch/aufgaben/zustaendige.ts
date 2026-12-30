export const NIEMAND = "";

interface Auswahl {
  ich: string;
  personen: readonly { id: string; name: string }[];
}

/** Zugänge, die Aufgaben bekommen können. Hat sie jemand, der nicht mehr dazugehört, steht er dabei, bis sie jemand anderes nimmt */
export function zustaendige(auswahl: Auswahl | null, aufgabe: { zustaendig: string | null; zustaendigName: string | null } | null) {
  const personen = auswahl?.personen ?? [];
  const bisher = aufgabe?.zustaendig;
  const weg =
    auswahl && bisher && !personen.some(({ id }) => id === bisher) ? [{ value: bisher, label: `${aufgabe.zustaendigName ?? "Bisher"} (ohne Zugang)` }] : [];
  return [
    ...weg,
    ...personen.map(({ id, name }) => ({ value: id, label: id === auswahl?.ich ? `${name} (du)` : name })),
    { value: NIEMAND, label: "Noch offen" },
  ];
}
