import { formatEuro } from "@haben/core";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { zeilenName } from "./art.ts";

/** Schon unterwegs oder vielleicht schon bezahlt: nicht mit „Alle auswählen“ und nur nach Rückfrage */
export const mitRueckfrage = (z: Zahlungszeile): boolean => z.rueckfragen.length > 0;

/** Vor einer Überweisung, die schon unterwegs oder bezahlt sein kann: was dafür spricht, je Zeile */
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
  return (
    <ConfirmDialog open={open} title="Schon bezahlt?" confirmLabel="Trotzdem weiter" danger onConfirm={onConfirm} onClose={onClose}>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {doppelt.map((z) => (
          <li key={z.key} style={{ overflowWrap: "anywhere" }}>
            <strong>
              {zeilenName(z)}, {formatEuro(z.betrag)}
            </strong>
            : {z.rueckfragen.join(". ")}
          </li>
        ))}
      </ul>
      <p>
        Überweist du trotzdem, geht das Geld vielleicht doppelt raus. Hast du eine Datei nie hochgeladen, vermerke das unter „Erzeugt“ als „Nicht ausgeführt“.
      </p>
    </ConfirmDialog>
  );
}
