import type { Todo } from "../../components/UebersichtAufgaben.tsx";

/** „Zu erledigen“ auf der Übersicht: Fragen, die auf die Firma warten, neue Dateien und geparkte Umsätze */
export function austauschAufgaben({ fuerMich, neueDateien, zuKlaeren }: { fuerMich: number; neueDateien: number; zuKlaeren: number }): Todo[] {
  const link = { action: "Ansehen", tone: "info", to: "/austausch" } as const;
  return [
    ...(fuerMich > 0 ? [{ title: `${fuerMich} ${fuerMich === 1 ? "Frage" : "Fragen"} der Steuerberatung`, detail: "Neue Fragen und Antworten", ...link }] : []),
    ...(neueDateien > 0
      ? [{ title: `${neueDateien} neue ${neueDateien === 1 ? "Datei" : "Dateien"} der Steuerberatung`, detail: "Liegt im Austausch", ...link }]
      : []),
    ...(zuKlaeren > 0
      ? [{ title: `${zuKlaeren} ${zuKlaeren === 1 ? "Umsatz" : "Umsätze"} zu klären`, detail: "Geparkt, noch ohne Gewinn und Umsatzsteuer", ...link }]
      : []),
  ];
}
