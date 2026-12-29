import { type EinladbareRolle, ROLLEN_LABEL } from "../../lib/rollen.ts";

const TEXTE: Record<EinladbareRolle, { titel: string; text: string }> = {
  steuerberatung: { titel: "Zugang für die Steuerberatung", text: "Der Zugang kann alles ansehen und herunterladen, aber nichts ändern." },
  vertrieb: { titel: `Zugang „${ROLLEN_LABEL.vertrieb}“`, text: "Der Zugang schreibt Angebote und bereitet Rechnungen als Entwurf vor." },
  mitarbeiter: { titel: "Zugang für Mitarbeiter", text: "Was der Zugang sieht und ändert, hat ein Inhaber für dich festgelegt." },
  inhaber: {
    titel: "Zugang als Inhaber",
    text: "Mit diesem Zugang hast du alle Rechte: Du buchst, schreibst Rechnungen fest, sendest an ELSTER, änderst Einstellungen und verwaltest die Zugänge.",
  },
};

/** Was der Zugang darf, damit die eingeladene Person weiß, was sie anlegt */
export const einladungstext = (role: EinladbareRolle, bearbeitet: boolean) =>
  role === "steuerberatung" && bearbeitet
    ? {
        ...TEXTE.steuerberatung,
        text: "Der Zugang kann die Buchhaltung ansehen und herunterladen. Was er darin auch bearbeitet, hat ein Inhaber für dich festgelegt.",
      }
    : TEXTE[role];
