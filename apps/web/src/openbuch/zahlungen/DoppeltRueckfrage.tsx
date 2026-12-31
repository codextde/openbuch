import { formatEuro } from "@haben/core";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { UmhaengenKnopf } from "../bank/SchonGebucht.tsx";
import { zeilenName } from "./art.ts";
import { VerschiedenKnopf } from "./VerschiedenKnopf.tsx";

/** Schon unterwegs, vielleicht schon bezahlt oder seit dem Vorbereiten geändert: nicht mit „Alle auswählen“ und nur nach Rückfrage */
export const mitRueckfrage = (z: Zahlungszeile): boolean => z.rueckfragen.length > 0;

/** Vor einer Überweisung, die schon bezahlt sein kann oder an jemand anderen ginge als vorbereitet: was dafür spricht, je Zeile */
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
    <ConfirmDialog open={open} title="Trotzdem überweisen?" confirmLabel="Trotzdem weiter" danger onConfirm={onConfirm} onClose={onClose}>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {doppelt.map((z) => (
          <li key={z.key} style={{ overflowWrap: "anywhere" }}>
            <strong>
              {zeilenName(z)}, {formatEuro(z.betrag)}
            </strong>
            : {z.rueckfragen.join(". ")}
            {z.rueckfragen.map((frage) => (
              <VerschiedenKnopf key={frage} zeile={z} frage={frage} onFertig={onClose} />
            ))}
            {z.beleg?.umhaengen && <UmhaengenKnopf documentId={z.beleg.documentId} transactionId={z.beleg.umhaengen} onFertig={onClose} />}
          </li>
        ))}
      </ul>
      <p>
        Überweist du trotzdem, geht das Geld vielleicht doppelt oder an den Falschen raus. Hast du eine Datei nie hochgeladen, vermerke das unter „Erzeugt“ als
        „Nicht ausgeführt“. „Trotzdem weiter“ gilt nur für die gewählten Überweisungen: Eine gleiche, die in der Liste bleibt, fragt weiter.
      </p>
    </ConfirmDialog>
  );
}
