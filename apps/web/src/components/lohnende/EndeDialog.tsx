import { datumText, LOHN_ENDE, type LohnEndeArt } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getLohnende, saveLohnendeFn } from "../../server/functions/lohn-ende.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";

export type Person = Awaited<ReturnType<typeof getLohnende>>["personen"][number];

const FOLGE: Record<LohnEndeArt, string> = {
  schliessung: "Alle Beschäftigungen sind schon beendet. Danach folgen Lohnnachweis und Abmeldungen.",
  "ohne-beschaeftigte": "Der Betrieb besteht weiter, zahlt aber keinen Lohn mehr. Ein Geschäftsführer ohne Sozialversicherung kann bleiben.",
  insolvenz: "Wer weiterarbeitet, wird zum Tag davor ab- und neu angemeldet. Wer freigestellt ist, bekommt eine Abmeldung mit Grund 71.",
  programmwechsel: "Alle Versicherten werden hier abgemeldet. Ab diesem Monat rechnet OpenBuch nichts mehr ab.",
};

export function EndeDialog({ personen, onClose }: { personen: Person[]; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveLohnendeFn);
  const { busy, notice, run } = useAction();
  const [art, setArt] = useState<LohnEndeArt>("schliessung");
  const [tag, setTag] = useState("");
  const [notiz, setNotiz] = useState("");
  const [abgelehnt, setAbgelehnt] = useState(false);
  const [frei, setFrei] = useState<Record<string, string>>({});
  const pruefung = useSubmitCheck({ tag: tag ? null : "Trag den Tag ein." }, { feldregeln: true });
  const betroffen = personen.filter((p) => p.versichert && tag !== "" && p.eintritt < tag && (p.austritt === null || p.austritt >= tag));
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const freigestellt = art === "insolvenz" ? betroffen.filter((p) => p.id in frei).map((p) => ({ employeeId: p.id, ab: frei[p.id] || tag })) : [];
    void run(async () => {
      await speichern({ data: { art, tag, notiz, abgelehnt, freigestellt } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title="Ende eintragen" onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Was passiert?" hint={FOLGE[art]}>
          {(control) => (
            <Select
              {...control}
              value={art}
              options={(Object.keys(LOHN_ENDE) as LohnEndeArt[]).map((value) => ({ value, label: LOHN_ENDE[value].name }))}
              onChange={(neu) => setArt(neu as LohnEndeArt)}
            />
          )}
        </Field>
        <Field label={LOHN_ENDE[art].tag} error={pruefung.error("tag")}>
          {(control) => <DatumFeld {...control} value={tag} onChange={setTag} />}
        </Field>
        {art === "insolvenz" && (
          <Field label="Beschluss des Gerichts" hint="Steht im Beschluss, davon hängt der Lohnnachweis ab, wenn der Betrieb weiterläuft">
            {(control) => (
              <Select
                {...control}
                value={abgelehnt ? "abgelehnt" : "eroeffnet"}
                options={[
                  { value: "eroeffnet", label: "Verfahren eröffnet" },
                  { value: "abgelehnt", label: "Mangels Masse abgelehnt" },
                ]}
                onChange={(wahl) => setAbgelehnt(wahl === "abgelehnt")}
              />
            )}
          </Field>
        )}
        {art === "insolvenz" && betroffen.length > 0 && (
          <fieldset className="stack">
            <legend>Wer ist freigestellt?</legend>
            <p className="small muted" style={{ margin: 0 }}>
              Alle anderen arbeiten weiter und bekommen ihren Lohn.
            </p>
            {betroffen.map((p) => (
              <div key={p.id} className="stack">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={p.id in frei}
                    onChange={(e) => setFrei(({ [p.id]: _, ...rest }) => (e.target.checked ? { ...rest, [p.id]: tag } : rest))}
                  />
                  {p.name}
                </label>
                {p.id in frei && (
                  <Field label={`${p.name} ist freigestellt ab`} hint={`Frühestens ${datumText(tag)}`}>
                    {(control) => <DatumFeld {...control} value={frei[p.id]!} min={tag} onChange={(ab) => setFrei((alt) => ({ ...alt, [p.id]: ab }))} />}
                  </Field>
                )}
              </div>
            ))}
          </fieldset>
        )}
        <Field label="Notiz (optional)" hint="Etwa Aktenzeichen oder Name des neuen Lohnbüros">
          {(control) => <input {...control} value={notiz} onChange={(e) => setNotiz(e.target.value)} maxLength={500} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Eintragen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
