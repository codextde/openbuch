import { formatDocumentNumber, MAX_NUMBER_FORMAT_LENGTH, numberFormatError } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getKorrekturNummern, saveKorrekturNummern } from "../../server/functions/korrektur-nummern.ts";

type Stand = Awaited<ReturnType<typeof getKorrekturNummern>>;

/** Einstellungen › Rechnungen: eigener Nummernkreis für Stornos und Korrekturen, ab Werk aus */
export function KorrekturNummernCard() {
  const laden = useServerFn(getKorrekturNummern);
  const { notice, run } = useAction();
  const [stand, setStand] = useState<Stand | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => void run(async () => setStand(await laden())), []);
  return (
    <section className="card" aria-labelledby="korrektur-nummern-heading">
      <h2 id="korrektur-nummern-heading">Nummern der Stornos und Korrekturen</h2>
      {stand ? (
        <Formular stand={stand} />
      ) : notice ? (
        <NoticeBanner notice={notice} />
      ) : (
        <p className="muted" role="status" style={{ margin: 0 }}>
          Nummern werden geladen …
        </p>
      )}
    </section>
  );
}

function Formular({ stand }: { stand: Stand }) {
  const speichern = useServerFn(saveKorrekturNummern);
  const { busy, notice, run } = useAction();
  const [eigene, setEigene] = useState(stand.format !== null);
  const [format, setFormat] = useState(stand.format ?? stand.vorschlag);
  const [naechste, setNaechste] = useState(String(stand.naechste));
  const zahl = Number(naechste);
  const problem = numberFormatError(format.trim());
  const zahlPasst = Number.isInteger(zahl) && zahl >= 1 && zahl <= 999_999;
  const beispiel = !problem && zahlPasst ? formatDocumentNumber(format.trim(), stand.datum, zahl) : null;
  const { form, error, check } = useSubmitCheck({
    format: eigene ? problem : null,
    naechste: eigene && !zahlPasst ? "Trag eine ganze Zahl ab 1 ein." : null,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(
      async () => {
        const neu = await speichern({ data: { format: eigene ? format.trim() : null, naechste: eigene ? zahl : stand.naechste } });
        setNaechste(String(neu.naechste));
      },
      eigene ? "Nummernkreis gespeichert. Er gilt für alles, was ab jetzt festgeschrieben wird." : "Stornos und Korrekturen zählen mit den Rechnungen.",
    );
  }

  return (
    <form ref={form} className="stack" onSubmit={onSubmit} aria-labelledby="korrektur-nummern-heading" noValidate>
      <label className="checkbox">
        <input type="checkbox" checked={eigene} onChange={(e) => setEigene(e.target.checked)} />
        <span>Eigener Nummernkreis statt der Rechnungsnummern</span>
      </label>
      {eigene && (
        <div className="form-grid">
          <Field
            label="Format"
            error={error("format")}
            hint={
              beispiel ? (
                <>
                  Nächste Nummer: <span className="mono">{beispiel}</span>
                </>
              ) : undefined
            }
          >
            {(control) => (
              <input
                {...control}
                name="format"
                className="mono"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                maxLength={MAX_NUMBER_FORMAT_LENGTH}
              />
            )}
          </Field>
          <Field label="Nächste laufende Nummer" error={error("naechste")} hint="Beginnt jedes Jahr bei 1. Zurücksetzen geht nicht.">
            {(control) => <input {...control} name="naechste" type="number" min={1} value={naechste} onChange={(e) => setNaechste(e.target.value)} />}
          </Field>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
