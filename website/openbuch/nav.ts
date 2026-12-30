/** Das Menü der Hilfe: die Gruppen aus website/src/nav.ts, nach Alltag sortiert, davor und dahinter die Seiten von OpenBuch */
import { hilfeUmbenennen } from "./umbenennen.ts";

/** Wie `Nav` in @speicherstadt/docs, das in der App nicht installiert ist */
type Namen = readonly [name: string, ...weitere: string[]];
type Seite = readonly [seite: string, ...Namen];
type Gruppe = { label: string | Namen; collapsed?: boolean; items: Nav };
export type Nav = readonly (Seite | Gruppe)[];
type Eintrag = Nav[number];

const istGruppe = (eintrag: Eintrag): eintrag is Gruppe => !Array.isArray(eintrag);

/** Reihenfolge der Gruppen; eine neue aus Haben kommt vor „Schnittstellen“ */
const VORN = ["Erste Schritte", "Verkauf", "Belege", "Ausgaben", "Bank", "Steuern", "Auswertungen", "Lohn", "Rechtsformen", "Buchhaltung und GoBD"];
const HINTEN = ["Schnittstellen", "Installation", "Betrieb"];
const ORIGINAL = ["Projekt", "Entwicklung"];
/** Steht in der Hilfe an anderer Stelle */
const VERSETZT = ["index", "ueberblick", "gehostet"];

const umbenannt = (eintrag: Eintrag): Eintrag =>
  istGruppe(eintrag) ? { ...eintrag, items: eintrag.items.map(umbenannt) } : [eintrag[0], hilfeUmbenennen(eintrag[1])];

export function hilfeNav(original: Nav): Nav {
  const gruppen = original.filter(istGruppe);
  const uebrige = original.filter((eintrag) => !istGruppe(eintrag) && !VERSETZT.includes(eintrag[0]));
  const bekannt = [...VORN, "Umzug und Import", ...HINTEN, ...ORIGINAL];
  const hole = (namen: readonly string[]) =>
    namen.flatMap((name) => gruppen.filter(({ label }) => label === name)).map((gruppe) => ({ ...(umbenannt(gruppe) as Gruppe), collapsed: true }));
  const neue = gruppen.map(({ label }) => String(label)).filter((label) => !bekannt.includes(label));
  return [
    ["index", "Start"],
    ["funktionen", "Funktionen"],
    ["ueberblick", "Alle Themen"],
    ...uebrige.map(umbenannt),
    ...hole(VORN),
    ...hole(["Umzug und Import"]).map((gruppe) => ({
      ...gruppe,
      items: [["umsteigen-lexware-office", "Umsteigen von Lexware Office"] as const, ...gruppe.items],
    })),
    ...hole(neue),
    ...hole(HINTEN).map((gruppe) =>
      gruppe.label === "Installation" ? { ...gruppe, items: [...gruppe.items, ["gehostet", "Ohne eigenen Server"] as const] } : gruppe,
    ),
    {
      label: "Quelltext und Herkunft",
      collapsed: true,
      items: [
        ["unterschiede-zu-haben", "Unterschiede zu Haben"],
        ...gruppen.filter(({ label }) => ORIGINAL.includes(String(label))).map((gruppe) => ({ ...gruppe, collapsed: true })),
      ],
    },
  ];
}

/** Alle Seiten eines Menüs */
export const seitenIm = (nav: Nav): string[] => nav.flatMap((eintrag) => (istGruppe(eintrag) ? seitenIm(eintrag.items) : [eintrag[0]]));
