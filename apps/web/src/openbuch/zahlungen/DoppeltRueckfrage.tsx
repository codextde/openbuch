import { formatEuro } from "@haben/core";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { formatDate } from "../../lib/format.ts";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { zeilenName } from "./art.ts";

/** Der offene Betrag ist ganz unterwegs: nicht mit „Alle auswählen“ und nur nach Rückfrage noch einmal */
export const schonUnterwegs = (z: Zahlungszeile): boolean => z.beleg !== null && z.beleg.unterwegs + z.betrag > z.beleg.offen;

/** Vor einer zweiten Überweisung zu einem Beleg, dessen offener Betrag schon unterwegs ist */
export function DoppeltRueckfrage({
  open,
  doppelt,
  onConfirm,
  onClose,
}: {
  open: boolean;
  doppelt: readonly Zahlungszeile[];
  onConfirm: () => void;
  onClose: () => void;
}) {
  const letzte = doppelt[0]?.beleg?.letzte;
  return (
    <ConfirmDialog
      open={open}
      title={doppelt.length === 1 ? "Noch einmal überweisen?" : `${doppelt.length} Belege noch einmal überweisen?`}
      confirmLabel="Trotzdem weiter"
      danger
      facts={doppelt.slice(0, 8).map((z) => ({ label: zeilenName(z), value: `${formatEuro(z.beleg?.unterwegs ?? 0)} unterwegs` }))}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        Dazu gibt es schon eine Überweisung{letzte ? `, zuletzt vom ${formatDate(letzte.erzeugtAm)}` : ""}. Führt die Bank beide aus, geht das Geld doppelt
        raus. Hast du die erste Datei nie hochgeladen, vermerke das unter „Erzeugt“ als „Nicht ausgeführt“.
      </p>
    </ConfirmDialog>
  );
}
