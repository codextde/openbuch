import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { type Rolle, ROLLEN_LABEL } from "../../lib/rollen.ts";
import { useAction } from "../../lib/use-action.ts";
import { changeRightsFn } from "../../server/functions/zugang.ts";
import { ersteRechte, type Grenze, vergebbareRollen } from "./auswahl.ts";
import type { Rechte } from "./bereiche.ts";
import { RechteFelder } from "./RechteFelder.tsx";

type AenderbareRolle = Exclude<Rolle, "inhaber">;

/** Rolle und Rechte eines Zugangs ändern. Der Dialog bleibt bei einem Fehler offen */
export function RechteDialog({
  konto,
  grenze,
  onClose,
  onDone,
}: {
  konto: { id: string; name: string; role: AenderbareRolle; rechte: Rechte };
  grenze: Grenze;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const router = useRouter();
  const change = useServerFn(changeRightsFn);
  const { busy, notice, run } = useAction();
  const [role, setRole] = useState<AenderbareRolle>(konto.role);
  const [wahl, setWahl] = useState({ rechte: konto.rechte, einzeln: true });
  const rollen = vergebbareRollen(grenze).filter((rolle): rolle is AenderbareRolle => rolle !== "inhaber");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const { geaendert } = await change({ data: { userId: konto.id, role, rechte: wahl.rechte } });
      await router.invalidate({ sync: true });
      onDone(geaendert ? `Rechte von ${konto.name} geändert. Laufende Sitzungen sind beendet.` : `Die Rechte von ${konto.name} bleiben, wie sie waren.`);
    });
  }

  return (
    <FormDialog open title={`Rechte von ${konto.name}`} onClose={onClose} gesperrt={busy}>
      <form onSubmit={onSubmit} noValidate>
        <Field label="Rolle">
          {(control) => (
            <Select
              {...control}
              value={role}
              options={rollen.map((rolle) => ({ value: rolle, label: ROLLEN_LABEL[rolle] }))}
              onChange={(value) => {
                setRole(value as AenderbareRolle);
                setWahl({ rechte: value === konto.role ? konto.rechte : ersteRechte(value as Rolle, grenze), einzeln: true });
              }}
            />
          )}
        </Field>
        <RechteFelder role={role} {...wahl} grenze={grenze} onChange={(rechte) => setWahl({ rechte, einzeln: true })} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Rechte speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
