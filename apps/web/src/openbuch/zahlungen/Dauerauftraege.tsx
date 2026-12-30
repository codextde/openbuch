import { amountError, formatEuro, ibanProblem, isValidBic, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate, groupedIban } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getDauerauftraege, loescheDauerauftragFn, richteDauerauftragEinFn, rufeDauerauftraegeAbFn } from "../../server/functions/zahlungsauftraege.ts";
import type { AuftragZeile, Dauerauftragszeile } from "../../server/modules/zahlungen/index.ts";
import { AuftragSchritt } from "./AuftragSchritt.tsx";
import { bankZurIban, brauchtBic, planText, RHYTHMUS_TEXT } from "./art.ts";
import { AuftragSendenDialog } from "./SendenDialog.tsx";
import { Zweckfeld } from "./UeberweisungDialog.tsx";
import { useBankdialog } from "./use-bankdialog.ts";

type Daten = Awaited<ReturnType<typeof getDauerauftraege>>;
type Konto = Daten["konten"][number];

/** Daueraufträge liegen bei der Bank: OpenBuch holt sie auf Klick, richtet neue ein und löscht, speichert sie aber nicht */
export function Dauerauftraege({ data, ich, onFertig }: { data: Daten; ich: string; onFertig: () => Promise<void> }) {
  const [auftrag, setAuftrag] = useState<AuftragZeile | null>(null);
  const konten = data.konten.filter((k) => k.arten.includes("dauerauftraege") || k.arten.includes("dauerauftrag"));
  return (
    <section className="card" aria-label="Daueraufträge">
      <h2 style={{ margin: 0, fontSize: 16 }}>Daueraufträge</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Daueraufträge führt deine Bank aus, auch ohne OpenBuch. Einen Auftrag ändern heißt: löschen und neu einrichten.
      </p>
      {konten.length === 0 && (
        <p className="muted" style={{ margin: 0 }}>
          Keine deiner verbundenen Banken bietet Daueraufträge über FinTS an.
        </p>
      )}
      {konten.map((k) => (
        <Kontoauftraege key={k.id} konto={k} heute={data.today} onAuftrag={setAuftrag} />
      ))}
      {auftrag && (
        <AuftragSendenDialog
          auftrag={auftrag}
          ich={ich}
          onClose={() => {
            setAuftrag(null);
            void onFertig();
          }}
        />
      )}
    </section>
  );
}

function Kontoauftraege({ konto, heute, onAuftrag }: { konto: Konto; heute: string; onAuftrag: (auftrag: AuftragZeile) => void }) {
  const abrufen = useServerFn(rufeDauerauftraegeAbFn);
  const loeschen = useServerFn(loescheDauerauftragFn);
  const [liste, setListe] = useState<Dauerauftragszeile[] | null>(null);
  const [ohneLohn, setOhneLohn] = useState(0);
  const [neu, setNeu] = useState(false);
  const [weg, setWeg] = useState<Dauerauftragszeile | null>(null);
  const { notice, setNotice, run, busy } = useAction();
  const bank = useBankdialog((ende) => {
    if (ende.art === "liste") {
      setListe(ende.dauerauftraege);
      setOhneLohn(ende.ohneLohn);
    } else setNotice({ tone: "danger", text: ende.meldung });
  });
  /** Nach einer Änderung stimmt die geholte Liste nicht mehr */
  function anlegen(auftrag: AuftragZeile) {
    setListe(null);
    onAuftrag(auftrag);
  }
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="zahlung-dauer-kopf">
        <h3 style={{ margin: 0, fontSize: 14 }}>{konto.name}</h3>
        <div className="actions">
          {konto.arten.includes("dauerauftraege") && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={bank.busy}
              onClick={() => void bank.starten(() => abrufen({ data: { bankAccountId: konto.id } }))}
            >
              {bank.busy && !bank.schritt ? "Warte auf die Bank …" : "Von der Bank holen"}
            </button>
          )}
          {konto.arten.includes("dauerauftrag") && (
            <button type="button" className="btn btn-sm" onClick={() => setNeu(true)}>
              Dauerauftrag einrichten …
            </button>
          )}
        </div>
      </div>
      <NoticeBanner notice={bank.schritt ? null : (bank.notice ?? notice)} />
      {liste?.length === 0 && ohneLohn === 0 && (
        <p className="muted" style={{ margin: 0 }}>
          Die Bank führt zu diesem Konto keinen Dauerauftrag.
        </p>
      )}
      {liste && ohneLohn > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {ohneLohn === 1 ? "Ein Dauerauftrag sieht" : `${ohneLohn} Daueraufträge sehen`} nach Lohn aus und {ohneLohn === 1 ? "steht" : "stehen"} hier nicht.
          Dafür brauchst du das Recht „Lohn“.
        </p>
      )}
      {liste && liste.length > 0 && (
        <div className="table">
          {liste.map((d) => (
            <div key={d.referenz} className="table-row zahlung-dauer-cols">
              <div className="zahlung-wer">
                <span className="zahlung-auftrag-wer">{d.empfaenger}</span>
                <span className="small mono">{groupedIban(d.iban)}</span>
                {d.zweck && <span className="small muted">{d.zweck}</span>}
              </div>
              <div className="zahlung-wer small">
                {planText(d.plan)}
                <span className="muted">
                  seit {formatDate(d.plan.ab)}
                  {d.plan.bis && ` bis ${formatDate(d.plan.bis)}`}
                </span>
              </div>
              <div className="num">{formatEuro(d.betrag)}</div>
              <div style={{ justifySelf: "end" }}>
                {d.loeschbar && konto.arten.includes("dauerauftrag_loeschen") && (
                  <button type="button" className="btn btn-sm" disabled={busy} aria-label={`Dauerauftrag an ${d.empfaenger} löschen`} onClick={() => setWeg(d)}>
                    Löschen …
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <FormDialog open={bank.schritt !== null} title="Daueraufträge holen" onClose={bank.vergessen} gesperrt={bank.busy}>
        {bank.schritt && <AuftragSchritt key={bank.schritt.vorgang} schritt={bank.schritt} dialog={bank} onAbbrechen={bank.vergessen} />}
      </FormDialog>
      {neu && <DauerauftragDialog kontoId={konto.id} heute={heute} onClose={() => setNeu(false)} onAngelegt={anlegen} />}
      <ConfirmDialog
        open={weg !== null}
        title="Dauerauftrag löschen?"
        confirmLabel="Weiter zur Freigabe"
        danger
        facts={weg ? [{ label: weg.empfaenger, value: formatEuro(weg.betrag), strong: true }] : []}
        onConfirm={() =>
          void run(async () => {
            const [auftrag] = await loeschen({ data: { referenz: weg!.referenz, schluessel: crypto.randomUUID(), bankAccountId: konto.id } });
            anlegen(auftrag!);
          })
        }
        onClose={() => setWeg(null)}
      >
        <p>Die Bank überweist ihn danach nicht mehr. Zum Löschen verlangt sie eine Freigabe.</p>
      </ConfirmDialog>
    </div>
  );
}

const LEER = { empfaenger: "", iban: "", bic: "", betrag: "", zweck: "", ab: "", bis: "", rhythmus: "monatlich" as keyof typeof RHYTHMUS_TEXT };

export function dauerauftragFehler(e: typeof LEER, heute: string) {
  const cent = parseEuro(e.betrag);
  return {
    empfaenger: e.empfaenger.trim() === "" ? "Gib den Empfänger ein." : null,
    iban: e.iban.trim() === "" ? "Gib die IBAN ein." : ibanProblem(e.iban),
    bic: brauchtBic(e.iban) && !isValidBic(e.bic) ? "Außerhalb des EWR braucht die Überweisung die BIC, 8 oder 11 Zeichen." : null,
    betrag: cent === null || cent <= 0 ? amountError("einen Betrag über 0") : null,
    ab: e.ab === "" ? "Gib den ersten Ausführungstag ein." : e.ab <= heute ? "Der erste Ausführungstag liegt frühestens morgen." : null,
    bis: e.bis !== "" && e.bis < e.ab ? "Der letzte Ausführungstag liegt vor dem ersten." : null,
  };
}

function DauerauftragDialog({
  kontoId,
  heute,
  onClose,
  onAngelegt,
}: {
  kontoId: string;
  heute: string;
  onClose: () => void;
  onAngelegt: (auftrag: AuftragZeile) => void;
}) {
  const einrichten = useServerFn(richteDauerauftragEinFn);
  const { busy, notice, run } = useAction();
  const [schluessel] = useState(() => crypto.randomUUID());
  const [e, setE] = useState(LEER);
  const { form, error, check } = useSubmitCheck(dauerauftragFehler(e, heute));
  const setze = (teil: Partial<typeof LEER>) => setE((bisher) => ({ ...bisher, ...teil }));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !check()) return;
    void run(async () => {
      const bic = brauchtBic(e.iban) ? e.bic : "";
      const [auftrag] = await einrichten({ data: { ...e, bic, betrag: parseEuro(e.betrag)!, bis: e.bis || null, schluessel, bankAccountId: kontoId } });
      onClose();
      onAngelegt(auftrag!);
    });
  }

  return (
    <FormDialog open title="Dauerauftrag einrichten" onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label="Dauerauftrag einrichten">
        <Field label="Empfänger" error={error("empfaenger")}>
          {(control) => (
            <input {...control} required maxLength={70} autoComplete="off" value={e.empfaenger} onChange={(x) => setze({ empfaenger: x.target.value })} />
          )}
        </Field>
        <Field label="IBAN" hint={bankZurIban(e.iban) || undefined} error={error("iban")}>
          {(control) => (
            <IbanInput
              {...control}
              className="mono"
              required
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={e.iban}
              onChange={(iban) => setze({ iban })}
            />
          )}
        </Field>
        {brauchtBic(e.iban) && (
          <Field label="BIC" error={error("bic")}>
            {(control) => (
              <input
                {...control}
                className="mono"
                required
                maxLength={11}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={e.bic}
                onChange={(x) => setze({ bic: x.target.value.toUpperCase() })}
              />
            )}
          </Field>
        )}
        <div className="form-row cols-2">
          <Field label="Betrag in €" error={error("betrag")}>
            {(control) => (
              <input
                {...control}
                required
                inputMode="decimal"
                className="num"
                autoComplete="off"
                value={e.betrag}
                onChange={(x) => setze({ betrag: x.target.value })}
              />
            )}
          </Field>
          <Field label="Rhythmus">
            {(control) => (
              <select {...control} value={e.rhythmus} onChange={(x) => setze({ rhythmus: x.target.value as keyof typeof RHYTHMUS_TEXT })}>
                {Object.entries(RHYTHMUS_TEXT).map(([wert, text]) => (
                  <option key={wert} value={wert}>
                    {text}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Erster Ausführungstag" error={error("ab")}>
            {(control) => <DatumFeld {...control} required value={e.ab} onChange={(ab) => setze({ ab })} />}
          </Field>
          <Field label="Letzter (optional)" error={error("bis")}>
            {(control) => <DatumFeld {...control} value={e.bis} onChange={(bis) => setze({ bis })} />}
          </Field>
        </div>
        <Zweckfeld wert={e.zweck} onChange={(zweck) => setze({ zweck })} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Weiter zur Freigabe
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
