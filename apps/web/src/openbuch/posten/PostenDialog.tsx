import { DARLEHEN_LAUFZEITEN, type DarlehenLaufzeit, type FreieArt, mitZinssatz, POSTEN_ARTEN } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { postenAendernFn, postenAnlegenFn } from "../../server/functions/posten.ts";
import { type PostenForm, postenEingabe, postenFehler, uebernahme } from "./eingabe.ts";

/* Sonstigen Posten anlegen oder ändern */

const LAUFZEITEN = ["bis1", "bis5", "ueber5"] as const satisfies DarlehenLaufzeit[];

type Teil = { f: PostenForm; aendern: (teil: Partial<PostenForm>) => void; error: (feld: keyof ReturnType<typeof postenFehler>) => string | undefined };

/** Zinssatz bei jedem Darlehen, Restlaufzeit nur bei dem vom Gesellschafter: Sie bestimmt das Konto */
function Konditionen({ f, aendern, error, gebucht }: Teil & { gebucht: boolean }) {
  if (!mitZinssatz(f.art)) return null;
  return (
    <div className="form-row cols-2">
      <Field label="Zinssatz im Jahr (%)" error={error("zinssatz")}>
        {(control) => <input {...control} className="num" inputMode="decimal" value={f.zinssatz} onChange={(e) => aendern({ zinssatz: e.target.value })} />}
      </Field>
      {f.art === "gesellschafterdarlehen" && (
        <Field label="Restlaufzeit beim Anlegen" hint={gebucht ? "Steht fest, seit gebucht ist." : undefined}>
          {(control) => (
            <select {...control} value={f.laufzeit} disabled={gebucht} onChange={(e) => aendern({ laufzeit: e.target.value as DarlehenLaufzeit })}>
              {LAUFZEITEN.map((l) => (
                <option key={l} value={l}>
                  {DARLEHEN_LAUFZEITEN[l].replace(/^Restlaufzeit /, "")}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </div>
  );
}

/** Bestand aus der Zeit vor OpenBuch; gebucht wird dabei nichts */
function Uebernahme({ f, aendern, error, heute }: Teil & { heute: string }) {
  return (
    <>
      <label className="checkbox">
        <input type="checkbox" checked={f.schonOffen} onChange={(e) => aendern({ schonOffen: e.target.checked })} />
        War schon offen, bevor du mit OpenBuch angefangen hast
      </label>
      {f.schonOffen && (
        <>
          <div className="form-row cols-2">
            <Field label="Offener Betrag (€)" error={error("offen")}>
              {(control) => <input {...control} className="amount" inputMode="decimal" value={f.offen} onChange={(e) => aendern({ offen: e.target.value })} />}
            </Field>
            <Field label="Stand vom">
              {(control) => <DatumFeld {...control} max={heute} value={f.offenAm} onChange={(offenAm) => aendern({ offenAm })} required />}
            </Field>
          </div>
          {POSTEN_ARTEN[f.art].seite === "beide" && (
            <Field label="Wer bekommt das Geld?">
              {(control) => (
                <select {...control} value={f.schuldet ? "wir" : "andere"} onChange={(e) => aendern({ schuldet: e.target.value === "wir" })}>
                  <option value="wir">Du musst es weitergeben</option>
                  <option value="andere">Du bekommst es zurück</option>
                </select>
              )}
            </Field>
          )}
          <p className="small muted">Der Betrag wird nicht gebucht. Bilanzierst du, gehört er in die Eröffnung.</p>
        </>
      )}
    </>
  );
}

interface Props {
  /** Gespeicherter Posten; null = neu */
  id: string | null;
  start: PostenForm;
  arten: readonly FreieArt[];
  /** Mit Buchungen stehen Art und Laufzeit fest */
  gebucht?: boolean;
  heute: string;
  onClose: () => void;
}

export function PostenDialog({ id, start, arten, gebucht = false, heute, onClose }: Props) {
  const router = useRouter();
  const navigate = useNavigate();
  const [anlegen, speichern] = [useServerFn(postenAnlegenFn), useServerFn(postenAendernFn)];
  const { busy, notice, run } = useAction();
  const [neueId] = useState(() => crypto.randomUUID());
  const [f, setF] = useState(start);
  const aendern = (teil: Partial<PostenForm>) => setF((alt) => ({ ...alt, ...teil }));
  const { form, error, check } = useSubmitCheck(postenFehler(f));
  const { label: _, hilfe } = POSTEN_ARTEN[f.art];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      if (id) {
        await speichern({ data: postenEingabe(id, f) });
        await router.invalidate();
        onClose();
        return;
      }
      await anlegen({ data: { posten: postenEingabe(neueId, f), uebernahme: uebernahme(f) } });
      await navigate({ to: "/sonstige-posten/$id", params: { id: neueId } });
    });
  };

  return (
    <FormDialog open title={id ? "Posten ändern" : "Posten anlegen"} onClose={onClose} gesperrt={busy}>
      <form ref={form} className="stack" onSubmit={onSubmit} noValidate>
        <Field label="Art" hint={hilfe}>
          {(control) => (
            <select {...control} value={f.art} disabled={gebucht} onChange={(e) => aendern({ art: e.target.value as FreieArt })}>
              {[...new Set([...arten, f.art])].map((art) => (
                <option key={art} value={art}>
                  {POSTEN_ARTEN[art].label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Bezeichnung" error={error("bezeichnung")}>
          {(control) => (
            <input
              {...control}
              value={f.bezeichnung}
              maxLength={200}
              placeholder="z. B. Mietkaution Büro"
              onChange={(e) => aendern({ bezeichnung: e.target.value })}
              required
            />
          )}
        </Field>
        <Field label="Mit wem">
          {(control) => <input {...control} value={f.partner} maxLength={200} onChange={(e) => aendern({ partner: e.target.value })} />}
        </Field>
        <div className="form-row cols-3">
          <Field label="Beginn">{(control) => <DatumFeld {...control} value={f.beginn} onChange={(beginn) => aendern({ beginn })} required />}</Field>
          <Field label="Ende laut Vertrag" error={error("ende")}>
            {(control) => <DatumFeld {...control} value={f.ende} onChange={(ende) => aendern({ ende })} />}
          </Field>
          <Field label="Betrag laut Vertrag (€)" error={error("betrag")}>
            {(control) => <input {...control} className="amount" inputMode="decimal" value={f.betrag} onChange={(e) => aendern({ betrag: e.target.value })} />}
          </Field>
        </div>
        <Konditionen f={f} aendern={aendern} error={error} gebucht={gebucht} />
        <Field label="Notiz">
          {(control) => <textarea {...control} rows={2} maxLength={2000} value={f.notiz} onChange={(e) => aendern({ notiz: e.target.value })} />}
        </Field>
        {!id && <Uebernahme f={f} aendern={aendern} error={error} heute={heute} />}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {id ? "Speichern" : "Anlegen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
