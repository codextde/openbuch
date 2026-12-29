import { type ReactNode, useState } from "react";
import { Segmented } from "../../components/Segmented.tsx";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { ERechnungBlatt } from "./ERechnungBlatt.tsx";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

const ANSICHTEN = [
  { value: "pdf", label: "PDF", name: "Die Rechnung, wie sie der Lieferant gestaltet hat" },
  { value: "daten", label: "Daten", name: "Was in der E-Rechnung steht; bei Abweichungen gilt das" },
] as const;

/** Der Beleg neben dem Formular; ein PDF mit eingebetteter E-Rechnung lässt sich auch als deren Daten zeigen */
export function BelegBlatt({ data, children }: { data: Detail; children: ReactNode }) {
  const [ansicht, setAnsicht] = useState<"pdf" | "daten">("pdf");
  const { eRechnung } = data.openbuch;
  if (!eRechnung?.ansicht) return children;
  if (eRechnung.quelle === "xrechnung") return <ERechnungBlatt belegId={data.document.id} ansicht={eRechnung.ansicht} />;
  return (
    <div className="stack">
      <Segmented label="Ansicht der Rechnung" options={[...ANSICHTEN]} value={ansicht} onChange={setAnsicht} />
      {ansicht === "daten" ? <ERechnungBlatt belegId={data.document.id} ansicht={eRechnung.ansicht} /> : children}
    </div>
  );
}
