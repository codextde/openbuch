import { DUNNING_LEVELS, formatEuro, germanDay, type DunningLevel } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { TeilenKnopf } from "../../components/Teilen.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { withdrawDunningFn } from "../../server/functions/openbuch-mahnlauf.ts";

interface Mahnung {
  id: string;
  level: number;
  date: string;
  dueDate: string;
  total: number;
  fee: number;
  flatFee: number;
  prepared: boolean;
  withdrawnAt: Date | null;
  withdrawnReason: string | null;
  nieGesendet: boolean;
}

/** Eine Mahnung an der Rechnung: Schreiben, Summe und Frist, Versand und „Zurücknehmen“; zurückgenommen bleibt sie mit dem Grund stehen */
export function MahnungZeile({
  mahnung,
  teilbar,
  bedienbar,
  onMail,
  onZurueckgenommen,
}: {
  mahnung: Mahnung;
  teilbar: boolean;
  bedienbar: boolean;
  onMail: (kind: "mahnung" | "ruecknahme") => void;
  onZurueckgenommen: (meldung: string) => void;
}) {
  const [fragt, setFragt] = useState(false);
  const name = `${DUNNING_LEVELS[mahnung.level as DunningLevel].label} vom ${formatDate(mahnung.date)}`;
  const { withdrawnAt } = mahnung;
  return (
    <div className="history-row">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <NewTabLink href={`/api/mahnung/${mahnung.id}`}>{name}</NewTabLink>
        {withdrawnAt && (
          <span className="small muted" style={{ display: "block" }}>
            Zurückgenommen am {formatDate(withdrawnAt)}: {mahnung.withdrawnReason}
          </span>
        )}
        {!withdrawnAt && mahnung.nieGesendet && (
          <span className="small muted" style={{ display: "block" }}>
            Ging nicht hinaus und zählt für keine Stufe
          </span>
        )}
      </div>
      <span className="small muted">
        {withdrawnAt ? <s>{formatEuro(mahnung.total)}</s> : `${formatEuro(mahnung.total)} bis ${formatDate(mahnung.dueDate)}`}
        {mahnung.prepared && " · von OpenBuch vorbereitet"}{" "}
        <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 12 }}>
          {bedienbar && withdrawnAt && (
            <button type="button" className="link-button" onClick={() => onMail("ruecknahme")}>
              Kunden informieren
            </button>
          )}
          {!withdrawnAt && teilbar && (
            <>
              {bedienbar && (
                <button type="button" className="link-button" onClick={() => onMail("mahnung")}>
                  per E-Mail
                </button>
              )}
              <TeilenKnopf pfade={[`/api/mahnung/${mahnung.id}`]} className="link-button" name={name} />
            </>
          )}
          {!withdrawnAt && bedienbar && (
            <button type="button" className="link-button" onClick={() => setFragt(true)}>
              Zurücknehmen
            </button>
          )}
        </span>
      </span>
      {fragt && <RuecknahmeDialog mahnung={mahnung} name={name} onClose={() => setFragt(false)} onDone={onZurueckgenommen} />}
    </div>
  );
}

function RuecknahmeDialog({ mahnung, name, onClose, onDone }: { mahnung: Mahnung; name: string; onClose: () => void; onDone: (meldung: string) => void }) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(withdrawDunningFn);
  const [reason, setReason] = useState("");
  const { busy, notice, run } = useAction();
  const heute = germanDay(new Date());
  const [holdUntil, setHoldUntil] = useState("");
  const { form, error, check } = useSubmitCheck({
    reason: reason.trim() === "" ? "Nenn einen Grund." : null,
    holdUntil: holdUntil && holdUntil < heute ? "Das Datum darf nicht in der Vergangenheit liegen." : null,
  });
  const kosten = mahnung.fee + mahnung.flatFee;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await zuruecknehmen({ data: { id: mahnung.id, reason, holdUntil: holdUntil || null } });
      await router.invalidate();
      onClose();
      onDone(`${name} ist zurückgenommen.`);
    });
  }

  return (
    <FormDialog open title="Mahnung zurücknehmen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} aria-label={`${name} zurücknehmen`} noValidate>
        <p style={{ marginBottom: 0 }}>
          {name} zählt danach für keine Stufe mehr{kosten > 0 ? `, und die Kosten von ${formatEuro(kosten)} werden nicht mehr verlangt` : ""}. Das Schreiben
          bleibt mit deinem Grund stehen. Das lässt sich nicht rückgängig machen.
        </p>
        <Field label="Grund" hint="Nur intern, etwa „Zahlung lag schon vor“." error={error("reason")}>
          {(control) => <input {...control} type="text" required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}
        </Field>
        <Field
          label="Nicht mahnen bis (optional)"
          hint="Ohne Datum steht dieselbe Stufe wieder zur Freigabe im Mahnlauf. Von selbst geht sie nicht mehr hinaus."
          error={error("holdUntil")}
        >
          {(control) => <DatumFeld {...control} min={heute} value={holdUntil} onChange={setHoldUntil} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Zurücknehmen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
