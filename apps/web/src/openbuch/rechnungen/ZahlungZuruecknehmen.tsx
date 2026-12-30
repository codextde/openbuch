import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import type { Zahlung } from "../../components/Zahlungen.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { zahlungZuruecknehmenFn } from "../../server/functions/openbuch-ohne-datei.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/** Knopf an einer Zahlung, die nicht über die Bank kam (ZahlungErfassen); eine Bankzahlung hebst du in der Bank auf */
export function ZahlungZuruecknehmen({ zahlung }: { zahlung: Zahlung }) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(zahlungZuruecknehmenFn);
  const { busy, notice, run } = useAction();
  const [fragt, setFragt] = useState(false);
  const bank = useRecht("bank");
  if (!bank || !zahlung.ohneBank || zahlung.reversed) return null;
  return (
    <>
      {" · "}
      <button type="button" className="link-button" disabled={busy} onClick={() => setFragt(true)}>
        Zurücknehmen
      </button>
      {notice?.tone === "danger" && (
        <span className="error" role="alert">
          {" "}
          {notice.text}
        </span>
      )}
      <ConfirmDialog
        open={fragt}
        title="Zahlung zurücknehmen?"
        facts={[
          { label: "Zahlung", value: `${zahlung.ohneBank} am ${formatDate(zahlung.date)}` },
          { label: "Betrag", value: formatEuro(zahlung.amount), strong: true },
        ]}
        confirmLabel="Zurücknehmen"
        danger
        onConfirm={() =>
          void run(async () => {
            await zuruecknehmen({ data: zahlung.id });
            await router.invalidate();
          })
        }
        onClose={() => setFragt(false)}
      >
        <p>OpenBuch bucht die Zahlung mit heutigem Datum zurück. Der Betrag ist danach wieder offen{zahlung.verrechnet && ", auch am anderen Beleg"}.</p>
      </ConfirmDialog>
    </>
  );
}
