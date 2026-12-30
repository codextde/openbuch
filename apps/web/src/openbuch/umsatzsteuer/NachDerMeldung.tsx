import { type Cents, formatEuro, kalenderjahr, periodKey, periodLabel } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { VorgangLink, vorgangZurHerkunft } from "../../components/Ledger.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { JOURNAL_SOURCE } from "../../lib/journal-herkunft.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { vermerkeAenderungFn } from "../../server/functions/ust-aenderungen.ts";
import type { AenderungNachMeldung, GeaenderteMeldung } from "../../server/modules/umsatzsteuer/index.ts";

const mitVorzeichen = (cents: Cents) => `${cents > 0 ? "+" : ""}${formatEuro(cents)}`;
const mehrzahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/**
 * Buchungen, die nach der gesendeten Voranmeldung kamen und eine Kennzahl ändern. Erledigte sind ausgeblendet und lassen
 * sich wieder zeigen und öffnen.
 */
export function NachDerMeldung({ meldung, titel, ebene = 2 }: { meldung: GeaenderteMeldung; titel: string; ebene?: 2 | 3 }) {
  const [erledigteZeigen, setErledigteZeigen] = useState(false);
  const [dialog, setDialog] = useState<AenderungNachMeldung | null>(null);
  const router = useRouter();
  const vermerken = useServerFn(vermerkeAenderungFn);
  const { busy, notice, run } = useAction();
  const erledigte = meldung.aenderungen.filter((a) => a.erledigt);
  const gezeigt = meldung.aenderungen.filter((a) => erledigteZeigen || !a.erledigt);
  const Ueberschrift = ebene === 2 ? "h2" : "h3";
  const oeffnen = (a: AenderungNachMeldung) =>
    void run(async () => {
      await vermerken({ data: { vatReturnId: meldung.vatReturnId, entryIds: [a.entryId], erledigt: false, begruendung: "" } });
      await router.invalidate();
    }, "Wieder offen.");
  return (
    <section className="card" aria-label={titel}>
      <div className="nach-meldung-kopf">
        <Ueberschrift style={{ margin: 0, fontSize: 16 }}>{titel}</Ueberschrift>
        <span className="small muted">gemeldet {formatDate(meldung.gesendetAm)}</span>
      </div>
      {gezeigt.length > 0 ? (
        <div className="table">
          <div className="table-row head nach-meldung-cols">
            <div>Gebucht</div>
            <div>Buchung</div>
            <div>Kennzahlen</div>
            <div className="num">Steuer</div>
            <div />
          </div>
          {gezeigt.map((a) => (
            <Zeile key={a.entryId} a={a} busy={busy} onErledigt={() => setDialog(a)} onOeffnen={() => oeffnen(a)} />
          ))}
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          {erledigte.length > 0 ? "Alle Änderungen sind erledigt." : "Keine Buchung seit der Meldung."}
        </p>
      )}
      {meldung.ohneBuchung.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Weitere Unterschiede ohne einzelne Buchung: {meldung.ohneBuchung.map((k) => `Kz ${k.kz} ${mitVorzeichen(k.betrag)}`).join(", ")}. Sie kommen etwa aus
          der Privatnutzung eines Fahrzeugs oder einem geänderten Leistungsdatum.
        </p>
      )}
      <NoticeBanner notice={notice} />
      {erledigte.length > 0 && (
        <button
          type="button"
          className="btn btn-sm"
          style={{ alignSelf: "flex-start" }}
          aria-expanded={erledigteZeigen}
          onClick={() => setErledigteZeigen(!erledigteZeigen)}
        >
          {erledigteZeigen ? "Erledigte ausblenden" : `${mehrzahl(erledigte.length, "erledigte", "erledigte")} anzeigen`}
        </button>
      )}
      {dialog && <ErledigtDialog meldung={meldung} aenderung={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}

function Zeile({ a, busy, onErledigt, onOeffnen }: { a: AenderungNachMeldung; busy: boolean; onErledigt: () => void; onOeffnen: () => void }) {
  const vorgang = vorgangZurHerkunft(a);
  const herkunft = JOURNAL_SOURCE[a.sourceType as keyof typeof JOURNAL_SOURCE] ?? a.sourceType;
  return (
    <div className="table-row nach-meldung-cols">
      <div className="small muted">{formatDate(a.gebuchtAm)}</div>
      <div className="zahlung-wer">
        <Link
          to="/buchungen"
          search={{ jahr: kalenderjahr(a.datum), monat: Number(a.datum.slice(5, 7)) }}
          hash={`buchung-${a.entryId}`}
          style={{ overflowWrap: "anywhere" }}
        >
          {a.text}
        </Link>
        <span className="small muted">
          {formatDate(a.tag)} ·{" "}
          {vorgang ? (
            <VorgangLink vorgang={vorgang} rolle="inhaber">
              {herkunft}
            </VorgangLink>
          ) : (
            herkunft
          )}
        </span>
        {a.erledigt && (
          <span className="small">
            Erledigt {formatDate(a.erledigt.am)}: {a.erledigt.begruendung}
          </span>
        )}
      </div>
      <div className="small">
        {a.kennzahlen.map((k) => (
          <div key={k.kz}>
            <span className="muted">Kz {k.kz}</span> {mitVorzeichen(k.betrag)}
          </div>
        ))}
      </div>
      <div className="num">{a.steuer === 0 ? "–" : mitVorzeichen(a.steuer)}</div>
      <div style={{ justifySelf: "end" }}>
        {a.erledigt ? (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onOeffnen} aria-label={`${a.text}: wieder öffnen`}>
            Wieder öffnen
          </button>
        ) : (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onErledigt} aria-label={`${a.text}: erledigt`}>
            Erledigt …
          </button>
        )}
      </div>
    </div>
  );
}

function ErledigtDialog({ meldung, aenderung, onClose }: { meldung: GeaenderteMeldung; aenderung: AenderungNachMeldung; onClose: () => void }) {
  const router = useRouter();
  const vermerken = useServerFn(vermerkeAenderungFn);
  const { busy, notice, run } = useAction();
  const [begruendung, setBegruendung] = useState("");
  const { form, error, check } = useSubmitCheck({ begruendung: begruendung.trim() ? null : "Gib an, warum die Meldung so bleiben kann." });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await vermerken({ data: { vatReturnId: meldung.vatReturnId, entryIds: [aenderung.entryId], erledigt: true, begruendung } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }

  return (
    <FormDialog open title="Änderung als erledigt vermerken" onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label="Änderung als erledigt vermerken">
        <p style={{ margin: 0 }}>
          {aenderung.text}, {periodLabel(meldung.period)}: {aenderung.steuer === 0 ? "keine Steuer" : `${mitVorzeichen(aenderung.steuer)} Steuer`}
        </p>
        <Field label="Begründung" error={error("begruendung")} hint="Etwa „geht in die Umsatzsteuererklärung“; sie bleibt zur Buchung nachlesbar">
          {(control) => <textarea {...control} rows={3} maxLength={500} value={begruendung} onChange={(e) => setBegruendung(e.target.value)} />}
        </Field>
        <p className="small muted" style={{ margin: 0 }}>
          War die Voranmeldung falsch, musst du sie unverzüglich berichtigen (§ 153 Abs. 1 AO). Der Vermerk hier ändert an der Meldung nichts.
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Erledigt
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Auf der Seite eines Zeitraums: nur dieser, mit dem Weg zu allen */
export function NachDerMeldungImZeitraum({ meldung }: { meldung: GeaenderteMeldung }) {
  return (
    <>
      <NachDerMeldung key={meldung.vatReturnId} meldung={meldung} titel="Seit der Meldung geändert" />
      <p className="small" style={{ margin: 0 }}>
        <Link to="/umsatzsteuer/aenderungen" search={{ jahr: meldung.period.year }}>
          Änderungen nach allen Meldungen {meldung.period.year}
        </Link>
      </p>
    </>
  );
}

/** Liste über alle Voranmeldungen eines Jahres */
export function AlleAenderungen({ meldungen, jahr }: { meldungen: GeaenderteMeldung[]; jahr: number }) {
  if (meldungen.length === 0)
    return (
      <section className="card">
        <p className="muted" style={{ margin: 0 }}>
          Seit den Voranmeldungen {jahr} hat keine Buchung eine Kennzahl geändert.
        </p>
      </section>
    );
  return meldungen.map((m) => <NachDerMeldung key={periodKey(m.period)} meldung={m} titel={periodLabel(m.period)} />);
}
