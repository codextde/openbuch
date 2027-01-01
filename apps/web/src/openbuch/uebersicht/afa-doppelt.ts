import type { Todo } from "../../components/UebersichtAufgaben.tsx";

/** Eine Anlage steht in einem Monat zweimal im Journal; die Seite der Anlagen nennt Monat und Buchung */
export const AFA_DOPPELT: Todo = {
  id: "afa-doppelt",
  title: "Doppelt gebuchte AfA stornieren",
  detail: "Der Monat steht mehrfach im Journal",
  action: "Ansehen",
  tone: "warn",
  to: "/anlagen",
};
