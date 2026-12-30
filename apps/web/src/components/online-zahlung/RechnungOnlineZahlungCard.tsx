import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { getRechnungOnlineZahlung, markiereZahlungZugeordnet, setRechnungOnlineZahlung } from "../../server/functions/online-zahlung.ts";
import type { RechnungOnlineZahlung } from "../../server/modules/online-zahlung/index.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ZahlungZeile } from "./ZahlungZeile.tsx";

type Zahlung = NonNullable<RechnungOnlineZahlung>["zahlungen"][number];

/** Ob der Kunde diese Rechnung online bezahlen kann, und was er bezahlt hat. Ohne verbundenen Anbieter fehlt die Karte */
export function RechnungOnlineZahlungCard({ id, entwurf }: { id: string; entwurf?: true }) {
  const laden = useServerFn(getRechnungOnlineZahlung);
  const setzen = useServerFn(setRechnungOnlineZahlung);
  const zuordnen = useServerFn(markiereZahlungZugeordnet);
  const router = useRouter();
  const darf = useRecht("festschreiben");
  const darfZuordnen = useRecht("bank");
  const { busy, notice, run } = useAction();
  const [frage, setFrage] = useState<Zahlung | null>(null);
  const [daten, setDaten] = useState<RechnungOnlineZahlung>(null);
  const holen = useCallback(async () => setDaten(await laden({ data: id })), [laden, id]);
  useEffect(() => {
    // Ohne Verbindung fehlt nur diese Karte, die Rechnung steht trotzdem da
    if (darf) holen().catch(() => setDaten(null));
  }, [darf, holen]);

  if (!daten) return null;
  const { eingerichtet, erlaubt, hindernis, zahlungen } = daten;
  // Bezahlt oder storniert gibt es nichts mehr zu schalten; dann bleibt nur, was gezahlt wurde
  const schaltbar = eingerichtet && (hindernis === null || hindernis.grund === "zu_klein" || hindernis.grund === "einbehalt");
  if (!schaltbar && zahlungen.length === 0) return null;

  const umschalten = (enabled: boolean) =>
    run(async () => {
      await setzen({ data: { invoiceId: id, enabled } });
      await holen();
    });

  const markieren = (zahlung: Zahlung) =>
    run(async () => {
      await zuordnen({ data: zahlung.id });
      await holen();
      await router.invalidate();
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
      {zahlungen
        .filter((z) => z.wartet && darfZuordnen)
        .map((z) => (
          <button key={z.id} type="button" className="link-button" disabled={busy} style={{ alignSelf: "flex-start" }} onClick={() => setFrage(z)}>
            {formatEuro(z.betrag)} als zugeordnet markieren
          </button>
        ))}
      <ConfirmDialog
        open={frage !== null}
        title={`Zahlung über ${formatEuro(frage?.betrag ?? 0)} als zugeordnet markieren?`}
        confirmLabel="Als zugeordnet markieren"
        onConfirm={() => frage && void markieren(frage)}
        onClose={() => setFrage(null)}
      >
        <p>Mach das, wenn du das Geld schon gebucht oder dem Kunden erstattet hast. OpenBuch bucht dabei nichts.</p>
        <p>Danach gilt wieder der offene Betrag der Rechnung: Der Kunde kann ihn bezahlen, und du kannst ihn anmahnen.</p>
      </ConfirmDialog>
      <NoticeBanner notice={notice} />
    </section>
  );
}
