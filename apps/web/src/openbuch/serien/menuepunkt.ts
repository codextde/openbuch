import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";

interface Rechnung {
  id: string;
  kind: string;
  variant: string | null;
  documentType?: string | null | undefined;
}

/** „Als wiederkehrende Rechnung“ im Menü ⋯; ohne das Recht auf eine neue Vorlage lässt das Menü den Link weg */
export const alsSerie = ({ id, kind, variant, documentType }: Rechnung, ungespeichert = false): ActionMenuItem[] =>
  kind !== "rechnung" || variant !== null || documentType
    ? []
    : [
        {
          key: "serie",
          label: "Als wiederkehrende Rechnung",
          icon: "repeat",
          href: `/rechnungen/wiederkehrend/neu?rechnung=${id}`,
          ...(ungespeichert ? { disabled: true, hinweis: "Speichere den Entwurf zuerst." } : {}),
        },
      ];
