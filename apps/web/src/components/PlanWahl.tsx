import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { PLAN_NAME_MAX } from "../lib/plan-posten.ts";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { aktivierePlanFn, benennePlanFn, kopierePlanFn } from "../server/functions/planungen.ts";
import type { Plan, PlanSeite } from "../server/modules/auswertungen/index.ts";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { reglerEingabe } from "./PlanVorgaben.tsx";
import { Select } from "./Select.tsx";

/* Mehrere Pläne je Wirtschaftsjahr (AU-059): wechseln, kopieren, umbenennen, aktiv setzen und herunterladen (AU-061) */

interface PlanWahlProps {
  seite: PlanSeite;
  schreiben: boolean;
  jahrName: (jahr: number) => string;
}

export function PlanWahl({ seite: { jahr, plan, plaene, planbareJahre }, schreiben, jahrName }: PlanWahlProps) {
  const navigate = useNavigate();
  const router = useRouter();
  const aktivieren = useServerFn(aktivierePlanFn);
  const { busy, notice, run } = useAction();
  const [dialog, setDialog] = useState<"kopieren" | "umbenennen" | null>(null);
  const oeffnen = (id: string | undefined, nach = jahr) => navigate({ to: "/auswertungen/planung", search: { jahr: nach, ...(id ? { plan: id } : {}) } });
  if (!plan) {
    // Beim Anlegen eines weiteren Plans führt die Auswahl zurück
    return plaene.length > 0 ? (
      <button type="button" className="btn" onClick={() => void oeffnen(undefined)}>
        Zurück zum Plan
      </button>
    ) : null;
  }
  const menu: ActionMenuItem[] = [
    ...(plan.aktiv
      ? []
      : [
          {
            key: "aktiv",
            label: "Aktiv setzen",
            hinweis: "Gilt dann in BWA und Liquiditätsvorschau",
            disabled: busy,
            onSelect: () =>
              void run(async () => {
                await aktivieren({ data: { id: plan.id, version: plan.version } });
                await router.invalidate({ sync: true });
              }),
          },
        ]),
    { key: "kopieren", label: "Kopieren", onSelect: () => setDialog("kopieren") },
    { key: "umbenennen", label: "Umbenennen", onSelect: () => setDialog("umbenennen") },
    ...(planbareJahre.includes(jahr)
      ? [
          {
            key: "neu",
            label: "Weiteren Plan anlegen",
            trenner: true,
            onSelect: () => void navigate({ to: "/auswertungen/planung", search: { jahr, neu: 1 } }),
          },
        ]
      : []),
  ];
  return (
    <>
      {plaene.length > 1 && (
        <Select
          label="Plan wählen"
          value={plan.id}
          options={plaene.map((p) => ({ value: p.id, label: p.aktiv ? `${p.name} · aktiv` : p.name }))}
          onChange={(id) => void oeffnen(id)}
        />
      )}
      {(["csv", "pdf"] as const).map((format) => (
        <a key={format} className="btn" href={`/api/auswertungen/planung/${format}?plan=${plan.id}`} download>
          {format.toUpperCase()}
        </a>
      ))}
      {schreiben && <MoreActionsMenu label="Weitere Aktionen zum Plan" items={menu} />}
      <NoticeBanner notice={notice} />
      {dialog && (
        <PlanNameDialog
          key={dialog}
          kopieren={dialog === "kopieren"}
          plan={plan}
          jahre={planbareJahre}
          jahrName={jahrName}
          onClose={() => setDialog(null)}
          onKopiert={(id, nach) => void oeffnen(id, nach)}
        />
      )}
    </>
  );
}

interface PlanNameDialogProps {
  kopieren: boolean;
  plan: Plan;
  jahre: readonly number[];
  jahrName: (jahr: number) => string;
  onClose: () => void;
  onKopiert: (id: string, jahr: number) => void;
}

function PlanNameDialog({ kopieren, plan, jahre, jahrName, onClose, onKopiert }: PlanNameDialogProps) {
  const router = useRouter();
  const [kopie, benennen] = [useServerFn(kopierePlanFn), useServerFn(benennePlanFn)];
  const { busy, notice, run } = useAction();
  // Meist geht es ins nächste Jahr: Dort ist der Name noch frei
  const [jahr, setJahr] = useState(jahre.find((j) => j > plan.jahr) ?? jahre.at(-1) ?? plan.jahr);
  const vorgabe = (j: number) => (kopieren && j === plan.jahr ? `${plan.name} (Kopie)`.slice(0, PLAN_NAME_MAX) : plan.name);
  const [name, setName] = useState<string | null>(null);
  const [veraenderung, setVeraenderung] = useState("");
  const wert = name ?? vorgabe(jahr);
  const prozent = reglerEingabe(veraenderung);
  const { form, error, check } = useSubmitCheck({ name: wert.trim() === "" ? "Gib einen Namen ein." : null, veraenderung: prozent.fehler });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      if (kopieren) {
        const { id } = await kopie({ data: { id: plan.id, jahr, name: wert, veraenderung: prozent.regler } });
        onClose();
        onKopiert(id, jahr);
        return;
      }
      await benennen({ data: { id: plan.id, version: plan.version, name: wert } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }

  const titel = kopieren ? `„${plan.name}“ kopieren` : "Plan umbenennen";
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        {kopieren && (
          <div className="form-row cols-2">
            <Field label="Für das Jahr">
              {(control) => (
                <Select
                  {...control}
                  value={String(jahr)}
                  options={jahre.map((j) => ({ value: String(j), label: jahrName(j) }))}
                  onChange={(j) => setJahr(Number(j))}
                />
              )}
            </Field>
            <Field label="Veränderung in %" hint="Nicht für Verträge, Abschreibungen und Zinsen" error={error("veraenderung")}>
              {(control) => (
                <input
                  {...control}
                  inputMode="text"
                  autoComplete="off"
                  placeholder="0"
                  value={veraenderung}
                  onChange={(e) => setVeraenderung(e.target.value)}
                />
              )}
            </Field>
          </div>
        )}
        <Field label="Name" error={error("name")}>
          {(control) => <input {...control} required maxLength={PLAN_NAME_MAX} autoComplete="off" value={wert} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {kopieren ? "Kopieren" : "Umbenennen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

interface PlanWerkzeugProps {
  /** Ob leere Positionen zu sehen sind; null, wo der Schalter nichts ändert */
  leere: boolean | null;
  onLeere: (an: boolean) => void;
  onPosition: (() => void) | undefined;
}

/** Über der Tabelle eines Plans: leere Positionen zeigen und eine eigene hinzufügen */
export function PlanWerkzeug({ leere, onLeere, onPosition }: PlanWerkzeugProps) {
  return (
    <div className="actions plan-werkzeug">
      {leere !== null && (
        <label className="checkbox">
          <input type="checkbox" checked={leere} onChange={(e) => onLeere(e.target.checked)} />
          Leere Positionen
        </label>
      )}
      {onPosition && (
        <button type="button" className="btn" onClick={onPosition}>
          Position hinzufügen
        </button>
      )}
    </div>
  );
}
