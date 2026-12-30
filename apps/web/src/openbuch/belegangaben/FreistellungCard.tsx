import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status, Trait } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { getFreistellungen, removeFreistellung, saveFreistellung, setFreistellungVorauswahl } from "../../server/functions/bau.ts";

type Eintrag = Awaited<ReturnType<typeof getFreistellungen>>[number];

/** Freistellungsbescheinigung zum Steuerabzug bei Bauleistungen (§ 48b EStG): hinterlegen, auf Rechnungen nennen, vor dem Ablauf erneuern */
export function FreistellungCard() {
  const laden = useServerFn(getFreistellungen);
  const vorauswaehlen = useServerFn(setFreistellungVorauswahl);
  const entfernen = useServerFn(removeFreistellung);
  const { busy, notice, setNotice, run } = useAction();
  const [liste, setListe] = useState<Eintrag[] | null>(null);
  const [neu, setNeu] = useState(false);
  const [weg, setWeg] = useState<Eintrag | null>(null);
  const neuLaden = async () => setListe(await laden());
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => void run(neuLaden), []);

  const aendern = (arbeit: () => Promise<unknown>, erfolg: string) =>
    void run(async () => {
      await arbeit();
      await neuLaden();
    }, erfolg);

  return (
    <section className="card" aria-labelledby="freistellung-heading">
      <h2 id="freistellung-heading">Freistellungsbescheinigung für Bauleistungen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Ohne sie behalten Kunden, die Unternehmer sind, 15 % deiner Rechnung für das Finanzamt ein (§ 48 EStG). Hinterlegt steht sie auf deinen Rechnungen und
        liegt ihnen bei. Unter Fristen erinnert OpenBuch an den Ablauf.
      </p>
      <NoticeBanner notice={notice} />
      {liste && liste.length > 0 && (
        <ul className="bedingungen-liste">
          {liste.map((f) => (
            <li key={f.id}>
              <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                Nummer {f.number} {f.gilt && f.preselect && <Trait>Vorausgewählt</Trait>}
                <div className="small muted">
                  {f.taxOffice} · {formatDate(f.validFrom)} bis {formatDate(f.validTo)}
                  {f.abgelaufen && (
                    <>
                      {" · "}
                      <Status inline>Abgelaufen</Status>
                    </>
                  )}
                </div>
              </div>
              <MoreActionsMenu
                label={`Aktionen für Nummer ${f.number}`}
                ghost
                schwebend
                items={[
                  f.preselect
                    ? {
                        key: "wahl",
                        label: "Nicht mehr vorauswählen",
                        onSelect: () => aendern(() => vorauswaehlen({ data: { id: f.id, preselect: false } }), "Neue Rechnungen beginnen ohne den Hinweis."),
                      }
                    : {
                        key: "wahl",
                        label: "Auf neuen Rechnungen vorauswählen",
                        onSelect: () => aendern(() => vorauswaehlen({ data: { id: f.id, preselect: true } }), "Neue Rechnungen nennen die Bescheinigung."),
                      },
                  { key: "weg", label: "Entfernen", icon: "trash", trenner: true, onSelect: () => setWeg(f) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn" disabled={busy || liste === null} onClick={() => setNeu(true)}>
          Bescheinigung hinterlegen
        </button>
      </div>
      {neu && (
        <FreistellungDialog
          onClose={() => setNeu(false)}
          onSaved={async () => {
            await neuLaden();
            setNeu(false);
            setNotice({ tone: "ok", text: "Die Bescheinigung ist hinterlegt." });
          }}
        />
      )}
      <ConfirmDialog
        open={weg !== null}
        title="Bescheinigung entfernen?"
        confirmLabel="Entfernen"
        danger
        onConfirm={() => weg && aendern(() => entfernen({ data: weg.id }), "Die Bescheinigung ist entfernt.")}
        onClose={() => setWeg(null)}
      >
        <p>Rechnungen, die sie schon tragen, behalten sie. Entwürfe mit dem Hinweis lassen sich erst mit einer anderen gültigen festschreiben.</p>
      </ConfirmDialog>
    </section>
  );
}

const LEER = { number: "", taxOffice: "", validFrom: "", validTo: "" };
type Feld = keyof typeof LEER | "file";

function FreistellungDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const speichern = useServerFn(saveFreistellung);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState(LEER);
  const [preselect, setPreselect] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [versucht, setVersucht] = useState(false);
  const fehler: Partial<Record<Feld, string>> = {
    ...(werte.number.trim() ? {} : { number: "Gib die Nummer der Bescheinigung an." }),
    ...(werte.taxOffice.trim() ? {} : { taxOffice: "Gib das Finanzamt an, das sie ausgestellt hat." }),
    ...(werte.validFrom ? {} : { validFrom: "Wähle, ab wann sie gilt." }),
    ...(werte.validTo === "" ? { validTo: "Wähle, bis wann sie gilt." } : werte.validTo < werte.validFrom ? { validTo: "Das Ende liegt vor dem Beginn." } : {}),
    ...(file ? {} : { file: "Wähle die PDF-Datei der Bescheinigung." }),
  };
  const zeige = (feld: Feld) => (versucht ? fehler[feld] : undefined);
  const setze = (feld: keyof typeof LEER) => (wert: string) => setWerte((prev) => ({ ...prev, [feld]: wert }));

  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setVersucht(true);
    if (Object.keys(fehler).length > 0) {
      const formular = event.currentTarget;
      requestAnimationFrame(() => formular.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    void run(async () => {
      const form = new FormData();
      for (const [name, wert] of Object.entries(werte)) form.set(name, wert);
      form.set("preselect", preselect ? "ja" : "nein");
      form.set("file", file!);
      await speichern({ data: form });
      await onSaved();
    });
  }

  return (
    <FormDialog open title="Freistellungsbescheinigung hinterlegen" onClose={onClose} gesperrt={busy}>
      <form noValidate className="stack" onSubmit={absenden}>
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <Field label="PDF der Bescheinigung" error={zeige("file")}>
            {(control) => <FilePicker {...control} accept="application/pdf,.pdf" onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)} />}
          </Field>
          <div className="form-row cols-2">
            <Field label="Nummer" hint="Auf dem Vordruck die Sicherheitsnummer" error={zeige("number")}>
              {(control) => (
                <input {...control} value={werte.number} maxLength={60} required autoComplete="off" onChange={(e) => setze("number")(e.target.value)} />
              )}
            </Field>
            <Field label="Ausgestellt vom" error={zeige("taxOffice")}>
              {(control) => (
                <input
                  {...control}
                  value={werte.taxOffice}
                  maxLength={120}
                  required
                  autoComplete="off"
                  placeholder="Finanzamt Regensburg"
                  onChange={(e) => setze("taxOffice")(e.target.value)}
                />
              )}
            </Field>
            <Field label="Gültig ab" error={zeige("validFrom")}>
              {(control) => <DatumFeld {...control} value={werte.validFrom} onChange={setze("validFrom")} required />}
            </Field>
            <Field label="Gültig bis" error={zeige("validTo")}>
              {(control) => <DatumFeld {...control} value={werte.validTo} onChange={setze("validTo")} required />}
            </Field>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={preselect} onChange={(e) => setPreselect(e.target.checked)} />
            Auf neuen Rechnungen vorauswählen
          </label>
        </fieldset>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Hinterlegen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
