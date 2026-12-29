import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { alsVorlageAnlegenMoeglich } from "../../lib/belegliste.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { useBelegdateien } from "./Belegdateien.tsx";
import { ERechnungPruefung, KorrekturStand } from "./ERechnungPruefung.tsx";
import { useKorrektur } from "./Korrektur.tsx";
import { SkontoDialog } from "./SkontoAmBeleg.tsx";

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
  const [skontoOffen, setSkontoOffen] = useState(false);
  // Vor dem Buchen steht der Knopf unter der Fälligkeit im Formular, danach ist das Formular gesperrt
  const skontoImMenue = seite.inhaber && doc.lockedAt && doc.payment === "bank" && !data.cancellation && !data.ausgeglichen && !openbuch.skonto.hindernis;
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
      ...(skontoImMenue ? [{ key: "skonto", label: openbuch.skonto.angabe ? "Skonto ändern" : "Skonto eintragen", onSelect: () => setSkontoOffen(true) }] : []),
      ...(alsDauerbeleg
        ? [{ key: "dauerbeleg", label: "Dauerbeleg daraus anlegen", onSelect: () => void navigate({ to: "/dauerbelege/neu", search: { beleg: doc.id } }) }]
        : []),
      ...dateien.menue,
      ...korrektur.menue,
    ],
    hinweise: (
      <>
        {korrektur.hinweise}
        <KorrekturStand data={data} inhaber={seite.inhaber} korrektur={korrektur} />
        {korrektur.dialoge}
        {dateien.hinweise}
        {skontoOffen && <SkontoDialog data={data} onClose={() => setSkontoOffen(false)} />}
      </>
    ),
    karten: (
      <>
        <ERechnungPruefung data={data} {...seite} korrektur={korrektur} />
        {dateien.karte}
      </>
    ),
  };
}
