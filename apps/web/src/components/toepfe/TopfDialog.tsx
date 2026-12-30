import { TOPF_ARTEN } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import type { MultiChange, MultiEntry } from "../../lib/multi-combobox.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveTopfFn } from "../../server/functions/toepfe.ts";
import type { TopfBericht } from "../../server/modules/liquiditaet/index.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MultiCombobox } from "../MultiCombobox.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";
import { eingabeAus, TOPF_ART_TEXT, type TopfFormular, topfFehler } from "./topf-eingabe.ts";

const ANSAGE: Record<MultiChange, string> = { added: "ausgewählt", removed: "entfernt", created: "ausgewählt" };

/** Topf anlegen oder ändern: Wie viel, dann eingeklappt wovon und wohin */
export function TopfDialog({
  vorgabe,
  daten,
  onClose,
  onDone,
}: {
  vorgabe: TopfFormular;
  daten: Pick<TopfBericht, "konten" | "kontakte" | "arten">;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveTopfFn);
  const { busy, notice, run } = useAction();
  const [f, setF] = useState(vorgabe);
  const setze = (teil: Partial<TopfFormular>) => setF({ ...f, ...teil });
  const { form, error, check } = useSubmitCheck(topfFehler(f));
  const titel = f.id ? "Topf ändern" : "Neuer Topf";
  const zahlkonten = daten.konten.filter((k) => k.zweck === "geschaeft" || k.zweck === "zahlungsdienstleister");
  const ruecklagekonten = daten.konten.filter((k) => k.mitIban && k.zweck !== "kreditkarte" && k.zweck !== "zahlungsdienstleister");
  const [weiteres, setWeiteres] = useState(
    vorgabe.konten.length + vorgabe.kontakte.length + vorgabe.arten.length > 0 || vorgabe.ziel !== "" || vorgabe.kontoId !== "",
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: eingabeAus(f) });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  const mehrere = (feld: "konten" | "kontakte" | "arten", label: string, alle: string, eintraege: MultiEntry[]) => (
    <Field label={label}>
      {(control) => (
        <MultiCombobox
          id={control.id}
          aria-describedby={control["aria-describedby"]}
          texts={{ name: label, create: (name) => name, remove: (name) => `${name} entfernen`, announce: (name, change) => `${name} ${ANSAGE[change]}` }}
          placeholder={alle}
          value={f[feld].flatMap((key) => eintraege.filter((e) => e.key === key))}
          onChange={(wahl) => setze({ [feld]: wahl.map((e) => e.key) })}
          search={(text) => eintraege.filter((e) => e.label.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 50)}
          noHits={() => "Nichts gefunden."}
        />
      )}
    </Field>
  );

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <Field label="Name" error={error("name")}>
          {(control) => <input {...control} value={f.name} maxLength={60} onChange={(e) => setze({ name: e.target.value })} />}
        </Field>
        <div className="form-row cols-2">
          <Field
            label="Füllt sich mit"
            hint={f.art === "umsatzsteuer" ? "Der Betrag kommt aus der Rechnung. Bis eine Zahlung zugeordnet ist, zählt sie hier nicht." : undefined}
          >
            {(control) => (
              <Select
                {...control}
                value={f.art}
                onChange={(art) => setze({ art: art as TopfFormular["art"], wert: "" })}
                options={TOPF_ARTEN.map((value) => ({ value, label: TOPF_ART_TEXT[value] }))}
              />
            )}
          </Field>
          {f.art !== "umsatzsteuer" && (
            <Field label={f.art === "betrag" ? "Betrag (€)" : "Satz (%)"} error={error("wert")}>
              {(control) => <input {...control} className="num" inputMode="decimal" value={f.wert} onChange={(e) => setze({ wert: e.target.value })} />}
            </Field>
          )}
        </div>
        {!f.id && (
          <Field label="Eingänge ab" hint="Leer: ab heute. Mit einem früheren Tag verteilt OpenBuch auch, was seitdem hereinkam.">
            {(control) => <DatumFeld {...control} value={f.ab} onChange={(ab) => setze({ ab })} />}
          </Field>
        )}
        <EinklappAbschnitt
          id="topf-weiteres"
          titel="Nur bestimmte Eingänge, Ziel und Konto"
          offen={weiteres || error("ziel") !== undefined}
          onOffen={setWeiteres}
        >
          <div className="stack">
            {mehrere(
              "arten",
              "Art der Einnahme",
              "Alle",
              daten.arten.map(({ key, label }) => ({ key, label })),
            )}
            {mehrere(
              "konten",
              "Eingang auf",
              "Alle Geschäftskonten",
              zahlkonten.map((k) => ({ key: k.id, label: k.name })),
            )}
            {mehrere(
              "kontakte",
              "Kunden",
              "Alle",
              daten.kontakte.map((k) => ({ key: k.id, label: k.name })),
            )}
            <Field label="Ziel (€)" error={error("ziel")} hint="Ist es erreicht, füllt sich der Topf nicht weiter.">
              {(control) => <input {...control} className="num" inputMode="decimal" value={f.ziel} onChange={(e) => setze({ ziel: e.target.value })} />}
            </Field>
            <Field label="Rücklagekonto" hint="Dorthin schlägt OpenBuch vor, den Topf zu überweisen.">
              {(control) => (
                <Select
                  {...control}
                  value={f.kontoId}
                  onChange={(kontoId) => setze({ kontoId })}
                  options={[{ value: "", label: "Keines" }, ...ruecklagekonten.map((k) => ({ value: k.id, label: k.name }))]}
                />
              )}
            </Field>
          </div>
        </EinklappAbschnitt>
        {f.id && <p className="small muted">Eine neue Regel oder ein neues Ziel gilt für Eingänge ab heute; was schon im Topf ist, bleibt.</p>}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
