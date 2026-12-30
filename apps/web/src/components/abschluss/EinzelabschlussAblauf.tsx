import { sperrendePunkte } from "../../lib/jahresabschluss.ts";
import { Ablauf } from "../Ablauf.tsx";
import type { AbschlussDaten } from "./AbschlussAblauf.tsx";

/** Einzelunternehmen haben weder Körperschaftsteuer-Schritt noch Ausschüttung oder Hinterlegung; hinterlegen muss die GmbH & Co. KG (§ 264a HGB). */
export function EinzelabschlussAblauf({ data }: { data: AbschlussDaten }) {
  const fehler = sperrendePunkte(data).length;
  const erledigt = Boolean(data.ebilanz?.sent || data.ebilanz?.vermerk);
  const schritt = !data.status ? (fehler ? 1 : 2) : !erledigt ? 3 : data.hinterlegung && !data.hinterlegung.hinterlegt ? 4 : null;
  const ziel = schritt === 1 ? "issues-heading" : schritt === 2 ? "close-heading" : schritt === 3 ? "ebilanz-heading" : "hinterlegung-heading";
  const text =
    schritt === 1
      ? "Offene Punkte klären"
      : schritt === 2
        ? `${data.year} nach fachlicher Prüfung abschließen`
        : schritt === 3
          ? "E-Bilanz an das Finanzamt senden"
          : "Bilanz beim Unternehmensregister hinterlegen";
  return (
    <Ablauf
      label="Ablauf des Jahresabschlusses"
      schritte={["Offene Punkte klären", "Abschließen", "E-Bilanz senden", ...(data.hinterlegung ? ["Hinterlegen"] : [])]}
      schritt={schritt}
      satz={
        schritt ? (
          <>
            <span>Nächster Schritt: </span>
            <a href={`#${ziel}`}>{text}</a>
          </>
        ) : (
          "Alle Schritte sind erledigt"
        )
      }
    />
  );
}
