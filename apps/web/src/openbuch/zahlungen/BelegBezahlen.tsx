import { formatEuro } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { getOffenZuZahlen, getVorabFormular } from "../../server/functions/zahlungen.ts";
import type { VorabFormular, VorabStand } from "../../server/modules/zahlungen/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { VorabDialog } from "./VorabDialog.tsx";

/** Die Liste „Überweisungen“, nur mit diesem Beleg und schon ausgewählt */
export const zurZahlung = (documentId: string, skonto = false) =>
  ({ to: "/ueberweisungen", search: { zahlung: `beleg:${documentId}`, ...(skonto && { skonto: true }) } }) as const;

/** Offener, gebuchter Beleg: ein Klick zur Überweisung */
export function BelegUeberweisen({ documentId, betrag, faellig }: { documentId: string; betrag: number; faellig: string | null }) {
  if (!useRecht("zahlungen")) return null;
  return (
    <div className="beleg-bezahlen">
      <span>
        <strong>{formatEuro(betrag)}</strong> offen{faellig && `, fällig am ${formatDate(faellig)}`}
      </span>
      <Link {...zurZahlung(documentId)} className="btn btn-sm">
        <Icon name="bank" />
        Jetzt überweisen
      </Link>
    </div>
  );
}

/**
 * Noch nicht gebuchter Beleg: Das Formular ist aus Kontakt und Auslesung ausgefüllt. `geoeffnet`: Der Beleg kam von
 * „Aus Foto oder Datei“ unter Überweisungen, das Formular geht auf, sobald er ausgelesen ist.
 */
export function BelegVorabUeberweisen(props: { documentId: string; stand: VorabStand; liest: boolean; ungespeichert: boolean; geoeffnet: boolean }) {
  const { documentId, stand, liest, ungespeichert, geoeffnet } = props;
  const navigate = useNavigate();
  const laden = useServerFn(getVorabFormular);
  const { busy, notice, setNotice, run } = useAction();
  const [formular, setFormular] = useState<VorabFormular | null>(null);
  const darf = useRecht("zahlungen");

  const oeffnen = () => {
    if (ungespeichert) return setNotice({ tone: "danger", text: "Speichere den Beleg zuerst, dann stimmen Empfänger und Betrag im Formular." });
    void run(async () => setFormular(await laden({ data: { documentId } })));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal, sobald die Auslesung fertig ist
  useEffect(() => {
    if (geoeffnet && !liest && darf) oeffnen();
  }, [geoeffnet, liest]);

  if (!darf) return null;
  return (
    <>
      <div className="beleg-bezahlen">
        <span>
          {stand.vorbereitet !== null
            ? `Überweisung über ${formatEuro(stand.vorbereitet)} vorbereitet`
            : liest
              ? "Der Beleg wird ausgelesen, danach füllt OpenBuch die Überweisung aus"
              : "Eilt die Rechnung? Überweise sie jetzt und buche sie später."}
        </span>
        <span className="actions">
          {stand.vorbereitet !== null && (
            <button type="button" className="btn btn-sm" onClick={oeffnen} disabled={busy}>
              Ändern
            </button>
          )}
          {stand.vorbereitet !== null ? (
            <Link {...zurZahlung(documentId)} className="btn btn-sm">
              <Icon name="bank" />
              Zur Überweisung
            </Link>
          ) : (
            <button type="button" className="btn btn-sm" onClick={oeffnen} disabled={busy || liest}>
              <Icon name="bank" />
              Jetzt überweisen
            </button>
          )}
        </span>
      </div>
      <NoticeBanner notice={notice} />
      {formular && (
        <VorabDialog
          formular={formular}
          onClose={() => {
            setFormular(null);
            if (geoeffnet) void navigate({ to: "/belege/$id", params: { id: documentId }, replace: true, ignoreBlocker: true });
          }}
          onDone={(skonto) => navigate({ ...zurZahlung(documentId, skonto), ignoreBlocker: true })}
        />
      )}
    </>
  );
}

/** Nach „Buchen und weiter“ steht schon der nächste Beleg da; der gebuchte lässt sich hier noch überweisen */
export function GeradeGebucht({ documentId }: { documentId: string }) {
  const laden = useServerFn(getOffenZuZahlen);
  const darf = useRecht("zahlungen");
  const [offen, setOffen] = useState<Awaited<ReturnType<typeof getOffenZuZahlen>>>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: je gebuchtem Beleg einmal
  useEffect(() => {
    if (darf)
      laden({ data: { documentId } })
        .then(setOffen)
        // Der Beleg ist gebucht; ohne Antwort fehlt nur die Abkürzung
        .catch(() => undefined);
  }, [documentId]);
  if (!offen) return null;
  return (
    <div className="banner banner-ok" role="status">
      <Icon name="check" />
      <span>
        {offen.lieferant} ist gebucht, {formatEuro(offen.betrag)} sind offen. <Link {...zurZahlung(documentId)}>Jetzt überweisen</Link>
      </span>
    </div>
  );
}
