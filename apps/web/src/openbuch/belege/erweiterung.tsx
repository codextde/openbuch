import type { ReactNode } from "react";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { ERechnungPruefung, KorrekturStand } from "./ERechnungPruefung.tsx";
import { useKorrektur } from "./Korrektur.tsx";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

/** Alles, was OpenBuch auf der Belegseite dazulegt, an einer Stelle: Menüpunkte, Hinweise über und Karten unter dem Formular */
export function useBelegErweiterung(
  data: Detail,
  seite: { inhaber: boolean; dirty: boolean },
): { menue: ActionMenuItem[]; hinweise: ReactNode; karten: ReactNode } {
  const korrektur = useKorrektur(data, seite);
  const { document: doc, openbuch } = data;
  return {
    menue: [...(openbuch.eRechnung ? [{ key: "xml", label: "E-Rechnung (XML) herunterladen", href: `/api/e-rechnung/${doc.id}` }] : []), ...korrektur.menue],
    hinweise: (
      <>
        {korrektur.hinweise}
        <KorrekturStand data={data} inhaber={seite.inhaber} korrektur={korrektur} />
        {korrektur.dialoge}
      </>
    ),
    karten: <ERechnungPruefung data={data} {...seite} korrektur={korrektur} />,
  };
}
