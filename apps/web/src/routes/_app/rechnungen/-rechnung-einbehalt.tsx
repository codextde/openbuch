import { formatEuro, formatPercent, type OffeneRate } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status } from "../../../components/Status.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useHeute } from "../../../lib/heute.ts";
import { useAction } from "../../../lib/use-action.ts";
import { einbehaltFaelligStellenFn, einbehaltWiederSpaeterFn } from "../../../server/functions/bau.ts";
import type { Detail } from "./-rechnung-daten.ts";

/** Rechnung mit Sicherheitseinbehalt: was davon jetzt zu zahlen ist und was der Kunde bis zum Ende der Frist behält */
export function EinbehaltKarte({ data, inhaber }: { data: Detail; inhaber: boolean }) {
  const today = useHeute();
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const faelligStellen = useServerFn(einbehaltFaelligStellenFn);
  const wiederSpaeter = useServerFn(einbehaltWiederSpaeterFn);
  const [frage, setFrage] = useState(false);
  const { invoice, statusFacts } = data;
  const raten = statusFacts?.raten;
  if (!raten?.einbehalt || statusFacts?.cancelledBy) return null;
  const [jetzt, einbehalt] = raten.stand as [OffeneRate, OffeneRate];
  const { retentionPercent } = data.extras;

  async function ausfuehren(aktion: typeof faelligStellen, meldung: string) {
    const ok = await run(async () => {
      await aktion({ data: invoice.id });
      await router.invalidate();
    });
    if (ok) setNotice({ tone: "ok", text: meldung, fokus: true });
  }

  return (
    <section className="card" aria-labelledby="einbehalt-heading">
      <h2 id="einbehalt-heading">Sicherheitseinbehalt</h2>
      {jetzt.amount > 0 && <Teil name="Ohne Einbehalt" teil={jetzt} today={today} />}
      <Teil name={retentionPercent === null ? "Einbehalt" : `Einbehalt ${formatPercent(retentionPercent)}`} teil={einbehalt} today={today} />
      <NoticeBanner notice={notice} />
      {inhaber && einbehalt.open > 0 && raten.calledOn && raten.calledOn < einbehalt.vereinbart && (
        <p className="small muted">
          Am {formatDate(raten.calledOn)} vorzeitig fällig gestellt, vereinbart war der {formatDate(einbehalt.vereinbart)}.{" "}
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => void ausfuehren(wiederSpaeter, "Der Einbehalt ist wieder zum vereinbarten Tag fällig.")}
          >
            Zurücknehmen
          </button>
        </p>
      )}
      {inhaber && einbehalt.open > 0 && einbehalt.dueDate > today && (
        <div className="korrektur-aktion">
          <button type="button" className="btn" disabled={busy} aria-describedby="einbehalt-hinweis" onClick={() => setFrage(true)}>
            Jetzt fällig stellen
          </button>
          <p id="einbehalt-hinweis" className="field-hint">
            Etwa wenn du dem Kunden dafür eine Bürgschaft gegeben hast.
          </p>
        </div>
      )}
      <ConfirmDialog
        open={frage}
        title="Einbehalt jetzt fällig stellen?"
        confirmLabel="Fällig stellen"
        facts={[
          { label: "Rechnung", value: invoice.number ?? "" },
          { label: "Kunde", value: invoice.buyer?.name ?? "" },
          { label: "Heute fällig wird", value: formatEuro(einbehalt.open), strong: true },
        ]}
        onConfirm={() => void ausfuehren(faelligStellen, "Der Einbehalt ist heute fällig, ab morgen lässt er sich mahnen.")}
        onClose={() => setFrage(false)}
      >
        <p>Die Rechnung bleibt, wie sie ist, und der Kunde bekommt davon keine Nachricht.</p>
      </ConfirmDialog>
    </section>
  );
}

function Teil({ name, teil: { open, amount, dueDate }, today }: { name: string; teil: OffeneRate; today: string }) {
  const rest = open === amount ? "" : `, noch ${formatEuro(open)}`;
  return (
    <div className="history-row">
      <div>
        {name}
        <span className="small muted" style={{ display: "block" }}>
          {open === 0 ? (
            "erledigt"
          ) : dueDate < today ? (
            <Status inline tone="warn" emphasis="urgent" detail={`Termin ${formatDate(dueDate)}${rest}`}>
              Überfällig
            </Status>
          ) : (
            `fällig ${formatDate(dueDate)}${rest}`
          )}
        </span>
      </div>
      <span className="amount">{formatEuro(amount)}</span>
    </div>
  );
}
