import type { Todo } from "../../components/UebersichtAufgaben.tsx";

/** „Zu erledigen“ auf der Übersicht: Fragen, die auf die Firma warten */
export function austauschAufgaben({ fuerMich }: { fuerMich: number }): Todo[] {
  if (fuerMich === 0) return [];
  return [
    {
      title: `${fuerMich} ${fuerMich === 1 ? "Frage" : "Fragen"} der Steuerberatung`,
      detail: "Neue Fragen und Antworten",
      action: "Ansehen",
      tone: "info",
      to: "/austausch",
    },
  ];
}
