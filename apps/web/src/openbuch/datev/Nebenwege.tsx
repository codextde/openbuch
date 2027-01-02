import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { formatDateTime } from "../../lib/format.ts";
import type { DatevMonat } from "../../server/modules/kanzleiversand/index.ts";
import { anzahl } from "./begriffe.ts";

/** Für den ganzen Monat: schon anders übergeben, oder noch einmal alles senden */
export function Nebenwege({
  titel,
  gesperrt,
  mitErneut,
  vermerk,
  onErneut,
  onVermerk,
}: {
  titel: string;
  gesperrt: boolean;
  mitErneut: boolean;
  vermerk: DatevMonat["vermerk"];
  onErneut: () => void;
  onVermerk: (buchungen: number) => void;
}) {
  const [fragt, setFragt] = useState(false);
  return (
    <div className="actions">
      {vermerk && (
        <button type="button" className="btn" disabled={gesperrt} onClick={() => setFragt(true)}>
          Schon anders übergeben
        </button>
      )}
      {mitErneut && (
        <button type="button" className="btn" disabled={gesperrt} onClick={onErneut}>
          Ganzen Monat noch einmal senden
        </button>
      )}
      {vermerk && (
        <ConfirmDialog
          open={fragt}
          title={`${titel} als übergeben vermerken?`}
          confirmLabel="Als übergeben vermerken"
          onConfirm={() => onVermerk(vermerk.buchungen)}
          onClose={() => setFragt(false)}
        >
          <Vermerkfolgen {...vermerk} />
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Was vermerkt wird und was offen bleibt: Nachgebuchtes hat die Kanzlei mit einer früheren Datei nicht bekommen */
function Vermerkfolgen({ am, buchungen, spaeter }: NonNullable<DatevMonat["vermerk"]>) {
  const fehlen = "Fehlt der Kanzlei davon doch etwas, sendet OpenBuch es nicht mehr. Der Monat steht danach als von dir bestätigt da, nicht als vollständig.";
  if (buchungen === 0) return <p>Die offenen Belege dieses Monats gelten dann als übergeben, und OpenBuch sendet sie nicht mehr.</p>;
  if (!am)
    return (
      <p>
        {anzahl(buchungen, "Buchung gilt", "Buchungen gelten")} dann als übergeben, samt Belegen. Ein Stapel aus OpenBuch ist dafür nicht vermerkt. {fehlen}
      </p>
    );
  return (
    <>
      <p>
        {anzahl(buchungen, "Buchung", "Buchungen")} aus dem Stapel vom {formatDateTime(am)} {buchungen === 1 ? "gilt" : "gelten"} dann als übergeben, samt
        Belegen. {fehlen}
      </p>
      {spaeter > 0 && (
        <p>
          {anzahl(spaeter, "Buchung kam", "Buchungen kamen")} erst danach dazu und {spaeter === 1 ? "bleibt" : "bleiben"} offen, bis du sie sendest.
        </p>
      )}
    </>
  );
}
