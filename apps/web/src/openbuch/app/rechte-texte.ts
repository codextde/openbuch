import { APP_RECHTE, type AppRecht } from "./vertrag.ts";

/** Was in der App geht, und wie es heißt, wenn es mit einem Zugang nicht geht */
const TEXTE: Record<AppRecht, { geht: string; fehlt: string }> = {
  "app:sitzung": { geht: "OpenBuch öffnen, mit denselben Rechten wie hier", fehlt: "" },
  "belege:anlegen": { geht: "Belege fotografieren und hochladen", fehlt: "Belege hochladen" },
  "uebersicht:lesen": { geht: "Einnahmen, Ausgaben und offene Beträge auf einen Blick", fehlt: "Zahlen auf der Startseite und im Widget" },
  "app:mitteilungen": { geht: "Mitteilungen bekommen", fehlt: "Mitteilungen" },
};

const REIHE: readonly AppRecht[] = ["app:sitzung", "belege:anlegen", "uebersicht:lesen", "app:mitteilungen"];

export const wasGeht = (rechte: readonly AppRecht[]): string[] => REIHE.filter((recht) => rechte.includes(recht)).map((recht) => TEXTE[recht].geht);

/** Satz dazu, was mit diesem Zugang fehlt; null, wenn alles geht. Ein Recht, das die Rolle nie bekommt, verspricht er nicht */
export function wasFehlt(rechte: readonly AppRecht[]): string | null {
  const fehlt = APP_RECHTE.filter((recht) => !rechte.includes(recht)).map((recht) => TEXTE[recht].fehlt);
  return fehlt.length > 0 ? `Mit deinem Zugang nicht dabei: ${fehlt.join(", ")}.` : null;
}
