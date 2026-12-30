import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { formatDate } from "../../lib/format.ts";
import type { VoranmeldungUeberweisen as Ueberweisung } from "../../server/modules/zahlungen/index.ts";
import { GirocodeAngaben } from "./Girocode.tsx";

/** Zahllast einer Voranmeldung, die überwiesen wird: bis wann, wohin, und der GiroCode dazu */
export function VoranmeldungUeberweisen({ ueberweisung: u, faellig }: { ueberweisung: Ueberweisung; faellig: string }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        {u.ausfuehrung < faellig
          ? `Bis ${formatDate(u.ausfuehrung)} überweisen, dann ist das Geld am ${formatDate(faellig)} beim Finanzamt.`
          : "Jetzt überweisen: Bezahlt ist die Steuer erst, wenn das Geld beim Finanzamt ist."}{" "}
        <Link to="/ueberweisungen" search={{ art: "steuer" }}>
          Zu den Überweisungen
        </Link>
      </p>
      {u.code && (
        <EinklappAbschnitt id={`giro-${u.vatReturnId}`} titel="GiroCode" kurz={formatEuro(u.betrag)} offen={offen} onOffen={setOffen} ebene={3}>
          <GirocodeAngaben code={u.code} />
        </EinklappAbschnitt>
      )}
    </>
  );
}
