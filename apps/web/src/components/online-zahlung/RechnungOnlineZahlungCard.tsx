import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { getRechnungOnlineZahlung, setRechnungOnlineZahlung } from "../../server/functions/online-zahlung.ts";
import type { RechnungOnlineZahlung } from "../../server/modules/online-zahlung/index.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ZahlungZeile } from "./ZahlungZeile.tsx";

/** Ob der Kunde diese Rechnung online bezahlen kann, und was er bezahlt hat. Ohne verbundenen Anbieter fehlt die Karte */
export function RechnungOnlineZahlungCard({ id, entwurf }: { id: string; entwurf?: true }) {
  const laden = useServerFn(getRechnungOnlineZahlung);
  const setzen = useServerFn(setRechnungOnlineZahlung);
  const { busy, notice, run } = useAction();
  const [daten, setDaten] = useState<RechnungOnlineZahlung>(null);
  const holen = useCallback(async () => setDaten(await laden({ data: id })), [laden, id]);
  useEffect(() => {
    // Ohne Verbindung fehlt nur diese Karte, die Rechnung steht trotzdem da
    holen().catch(() => setDaten(null));
  }, [holen]);

  if (!daten) return null;
  const { eingerichtet, erlaubt, hindernis, zahlungen } = daten;
  // Bezahlt oder storniert gibt es nichts mehr zu schalten; dann bleibt nur, was gezahlt wurde
  const schaltbar = eingerichtet && (hindernis === null || hindernis.grund === "zu_klein");
  if (!schaltbar && zahlungen.length === 0) return null;

  const umschalten = (enabled: boolean) =>
    run(async () => {
      await setzen({ data: { invoiceId: id, enabled } });
      await holen();
    });

  return (
    <section className="card" aria-labelledby="online-zahlung-heading">
      <h2 id="online-zahlung-heading">Online bezahlen</h2>
      {schaltbar && (
        <label className="checkbox">
          <input type="checkbox" checked={erlaubt} disabled={busy} onChange={(e) => void umschalten(e.target.checked)} />
          Der Kunde kann über den Kundenlink bezahlen
        </label>
      )}
      {schaltbar && hindernis && !entwurf && (
        <p className="small muted" style={{ margin: 0 }}>
          {hindernis.text}
        </p>
      )}
      {zahlungen.map((z) => (
        <ZahlungZeile key={z.id} zahlung={z} />
      ))}
      <NoticeBanner notice={notice} />
    </section>
  );
}
