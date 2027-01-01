import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { alsVorlageAnlegenMoeglich } from "../../lib/belegliste.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { SchonGebucht } from "../bank/SchonGebucht.tsx";
import { BelegReise } from "../reisen/BelegReise.tsx";
import { Belegpflege } from "../verlauf/Belegpflege.tsx";
import { useBelegdateien } from "./Belegdateien.tsx";
import { ERechnungPruefung, KorrekturStand } from "./ERechnungPruefung.tsx";
import { useKorrektur } from "./Korrektur.tsx";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

/** Alles, was OpenBuch auf der Belegseite dazulegt, an einer Stelle: Menüpunkte, Hinweise über und Karten unter dem Formular */
export function useBelegErweiterung(
  data: Detail,
  seite: { inhaber: boolean; dirty: boolean },
): { menue: ActionMenuItem[]; hinweise: ReactNode; karten: ReactNode } {
  const navigate = useNavigate();
  const korrektur = useKorrektur(data, seite);
  const { document: doc, openbuch } = data;
  const dateien = useBelegdateien(data, { ...seite, zuDenSeiten: () => void navigate({ to: "/belege/$id/seiten", params: { id: doc.id } }) });
  // Aus dem Beleg wird eine Vorlage; er selbst bleibt, wie er ist. Bei Verträgen und Abschlägen steht dafür schon „Als Vorlage anlegen“ im Menü
  const dauerbelege = useBereichAktiv("/dauerbelege");
  const alsDauerbeleg =
    dauerbelege &&
    seite.inhaber &&
    doc.gross > 0 &&
    doc.documentDate &&
    !doc.recurringDocumentId &&
    !doc.abgelegtAm &&
    !data.cancellation &&
    !alsVorlageAnlegenMoeglich(doc, data, data.vorlagen);
  return {
    menue: [
      ...(openbuch.eRechnung ? [{ key: "xml", label: "E-Rechnung (XML) herunterladen", href: `/api/e-rechnung/${doc.id}` }] : []),
      ...(alsDauerbeleg
        ? [{ key: "dauerbeleg", label: "Dauerbeleg daraus anlegen", onSelect: () => void navigate({ to: "/dauerbelege/neu", search: { beleg: doc.id } }) }]
        : []),
      ...dateien.menue,
      ...korrektur.menue,
    ],
    hinweise: (
      <>
        <SchonGebucht documentId={doc.id} gebucht={doc.status === "gebucht"} zahlungen={openbuch.gebuchteZahlungen} />
        {korrektur.hinweise}
        <KorrekturStand data={data} inhaber={seite.inhaber} korrektur={korrektur} />
        {korrektur.dialoge}
        {dateien.hinweise}
        <BelegReise reisen={data.reisen} />
      </>
    ),
    karten: (
      <>
        <ERechnungPruefung data={data} {...seite} korrektur={korrektur} />
        {dateien.karte}
        <Belegpflege bezug={{ art: "beleg", id: doc.id }} titel={`Beleg ${[doc.supplierName, doc.invoiceNumber].filter(Boolean).join(" ")}`} />
      </>
    ),
  };
}
