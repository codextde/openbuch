import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { useIstInhaber } from "./use-recht.tsx";

/** Punkte im Menü eines Bankkontos, die das Konto selbst oder seine Verbindung ändern */
const NUR_INHABER = new Set(["verbindungen", "zugang", "einrichten", "name", "beginn", "gesamtstand"]);

/** Menü eines Bankkontos ohne die Punkte, die der Server nur dem Inhaber erlaubt */
export function useKontoPunkte(): (punkte: ActionMenuItem[]) => ActionMenuItem[] {
  const inhaber = useIstInhaber();
  return (punkte) => (inhaber ? punkte : punkte.filter(({ key }) => !NUR_INHABER.has(key)));
}
