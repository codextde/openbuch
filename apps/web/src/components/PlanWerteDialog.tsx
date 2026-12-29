import {
  amountError,
  formatDecimal,
  formatEuro,
  gleichmaessigAb,
  mitHandbetraegen,
  MONTHS,
  parseEuro,
  PLAN_KOSTENARTEN,
  planBetraege,
  planKostenartText,
  planZeileSchluessel,
  type Cents,
  type PlanKostenart,
  type PlanZeile,
} from "@haben/core";
import { type FormEvent, useId, useState } from "react";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import type { PlanSeite } from "../server/modules/auswertungen/index.ts";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Select } from "./Select.tsx";

type PlanKonto = PlanSeite["konten"][number];

/*
 * Beträge eines Plans von Hand (AU-056 bis AU-058): je Kostenart und Monat, auch als Jahresbetrag gleichmäßig verteilt, oder als eigene
 * Position, etwa für ein einzelnes Konto. Leere Monate einer Kostenart folgen dem Vorschlag.
 */

export type PlanWerteZiel =
  /** Die Beträge einer Kostenart, eine von mehreren der geöffneten Zeile */
  | { art: "kostenart"; kostenarten: readonly PlanKostenart[] }
  /** Eigene Position; ohne `zeile` eine neue */
  | { art: "position"; kostenart: PlanKostenart; zeile?: PlanZeile };

interface PlanWerteDialogProps {
  ziel: PlanWerteZiel;
  zeilen: readonly PlanZeile[];
  monate: readonly string[];
  konten: readonly PlanKonto[];
  onClose: () => void;
  /** Wirft, wenn das Speichern scheitert; der Dialog bleibt dann mit dem Fehler offen */
  onSpeichern: (zeilen: PlanZeile[], meldung: string) => Promise<void>;
}

const alsText = (betraege: readonly (Cents | null)[]) => betraege.map((b) => (b === null ? "" : formatDecimal(b)));
const monatName = (monat: string) => MONTHS[Number(monat.slice(5, 7)) - 1]!;
const KOSTENARTEN = PLAN_KOSTENARTEN.map((k) => ({ value: k, label: planKostenartText(k) }));

export function PlanWerteDialog({ ziel, zeilen, monate, konten, onClose, onSpeichern }: PlanWerteDialogProps) {
  const listeId = useId();
  const { busy, notice, run } = useAction();
  const speichern = (neu: PlanZeile[], meldung: string) => void run(() => onSpeichern(neu, meldung));
  const position = ziel.art === "position" ? ziel : null;
  const alt = position?.zeile;
  const [kostenart, setKostenart] = useState<PlanKostenart>(ziel.art === "position" ? ziel.kostenart : ziel.kostenarten[0]!);
  const [bezeichnung, setBezeichnung] = useState(alt?.bezeichnung ?? "");
  const [texte, setTexte] = useState(() => alsText(position ? (alt?.betraege ?? monate.map(() => null)) : planBetraege(zeilen, kostenart, monate)));
  const vorschlag = planBetraege(zeilen, kostenart, monate, true);
  const betraege = texte.map((text) => (text.trim() === "" ? null : parseEuro(text)));
  const falsch = texte.findIndex((text, i) => text.trim() !== "" && betraege[i] === null);
  const summe = betraege.reduce<Cents>((s, b, i) => s + (b ?? (position ? 0 : (vorschlag[i] ?? 0))), 0);
  const { form, error, check } = useSubmitCheck({
    bezeichnung: position && bezeichnung.trim() === "" ? "Gib eine Bezeichnung ein, etwa „Miete Lager“." : null,
    ...Object.fromEntries(texte.map((_, i) => [`monat${i}`, i === falsch ? amountError("einen Betrag") : null])),
  } as Record<"bezeichnung" | `monat${number}`, string | null>);
  const name = planKostenartText(kostenart);

  const onKostenart = (neu: PlanKostenart) => {
    setKostenart(neu);
    if (!position) setTexte(alsText(planBetraege(zeilen, neu, monate)));
  };

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    if (!position) return speichern(mitHandbetraegen(zeilen, kostenart, monate, betraege), `${name} gespeichert.`);
    const neu: PlanZeile = {
      kostenart,
      herkunft: "position",
      herkunftId: alt?.herkunftId ?? crypto.randomUUID(),
      bezeichnung: bezeichnung.trim(),
      basis: null,
      betraege: betraege.map((b) => b ?? 0),
      ausgenommen: null,
      steuersatz: alt?.kostenart === kostenart ? (alt.steuersatz ?? null) : null,
    };
    speichern(alt ? zeilen.map((z) => (gleich(z, alt) ? neu : z)) : [...zeilen, neu], `${neu.bezeichnung} gespeichert.`);
  }

  const titel = !position ? `${name} ändern` : alt ? "Position ändern" : "Position hinzufügen";
  const auswahl = position ? KOSTENARTEN : KOSTENARTEN.filter((k) => ziel.art === "kostenart" && ziel.kostenarten.includes(k.value));
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        {(position || auswahl.length > 1) && (
          <div className={position ? "form-row cols-2" : undefined}>
            <Field label="Kostenart">
              {(control) => <Select {...control} value={kostenart} options={auswahl} onChange={(k) => onKostenart(k as PlanKostenart)} />}
            </Field>
            {position && (
              <Field label="Konto oder Bezeichnung" error={error("bezeichnung")}>
                {(control) => (
                  <>
                    <input
                      {...control}
                      required
                      maxLength={200}
                      autoComplete="off"
                      list={listeId}
                      value={bezeichnung}
                      onChange={(e) => setBezeichnung(e.target.value)}
                    />
                    <datalist id={listeId}>
                      {konten
                        .filter((k) => k.kostenart === kostenart)
                        .map((k) => (
                          <option key={k.konto} value={`${k.konto} ${k.name}`} />
                        ))}
                    </datalist>
                  </>
                )}
              </Field>
            )}
          </div>
        )}
        <Verteilen monate={monate} onVerteilen={(neu) => setTexte(alsText(neu))} />
        <div className="plan-monatsfelder">
          {monate.map((monat, i) => (
            <Field key={monat} label={monatName(monat)} error={error(`monat${i}`)}>
              {(control) => (
                <input
                  {...control}
                  className="num"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={formatDecimal(position ? 0 : (vorschlag[i] ?? 0))}
                  value={texte[i]}
                  onChange={(e) => setTexte(texte.map((t, j) => (j === i ? e.target.value : t)))}
                />
              )}
            </Field>
          ))}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Zusammen <strong className="num">{formatEuro(summe)}</strong> ohne Umsatzsteuer.
          {position ? " Eine Position zählt zusätzlich zu dem, was schon geplant ist." : " Leere Monate folgen dem Vorschlag."}
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {alt && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                speichern(
                  zeilen.filter((z) => !gleich(z, alt)),
                  `${alt.bezeichnung} entfernt.`,
                )
              }
            >
              Entfernen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {position && !alt ? "Hinzufügen" : "Speichern"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const gleich = (a: PlanZeile, b: PlanZeile) => planZeileSchluessel(a) === planZeileSchluessel(b);

/** Füllt die Monate mit einem Betrag im Jahr oder je Monat, ab einem Monat (AU-057) */
function Verteilen({ monate, onVerteilen }: { monate: readonly string[]; onVerteilen: (betraege: Cents[]) => void }) {
  const [text, setText] = useState("");
  const [je, setJe] = useState<"jahr" | "monat">("jahr");
  const [ab, setAb] = useState(0);
  const [fehler, setFehler] = useState(false);
  const betrag = parseEuro(text);
  const verteilen = () => {
    setFehler(betrag === null);
    if (betrag === null) return;
    onVerteilen(je === "jahr" ? gleichmaessigAb(betrag, monate.length, ab) : monate.map((_, i) => (i < ab ? 0 : betrag)));
  };
  return (
    <div className="plan-verteilen">
      <Field label="Gleichmäßig füllen" error={fehler && betrag === null ? amountError("einen Betrag") : undefined}>
        {(control) => (
          <input
            {...control}
            className="num"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Betrag in €"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              verteilen();
            }}
          />
        )}
      </Field>
      <Field label="Betrag gilt">
        {(control) => (
          <Select
            {...control}
            value={je}
            options={[
              { value: "jahr", label: "im Jahr" },
              { value: "monat", label: "je Monat" },
            ]}
            onChange={(wert) => setJe(wert as typeof je)}
          />
        )}
      </Field>
      <Field label="Ab">
        {(control) => (
          <Select
            {...control}
            value={String(ab)}
            options={monate.map((m, i) => ({ value: String(i), label: monatName(m) }))}
            onChange={(i) => setAb(Number(i))}
          />
        )}
      </Field>
      <button type="button" className="btn" onClick={verteilen}>
        Eintragen
      </button>
    </div>
  );
}
