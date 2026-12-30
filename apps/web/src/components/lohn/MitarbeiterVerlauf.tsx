import { currentMonth } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate } from "../../lib/format.ts";
import { formatMonthLabel, formatMonthValue, parseMonth } from "../../lib/month-picker.ts";
import type { useAction } from "../../lib/use-action.ts";
import type { LohnWerte } from "../../server/db/openbuch/lohn.ts";
import { beendeBeschaeftigungFn, type getMitarbeiter, loescheLohndatenFn, loescheMitarbeiterFn, wiedereinstellenFn } from "../../server/functions/lohn.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { MoreActionsMenu } from "../MoreActionsMenu.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { aenderungen } from "./lohnwerte-text.ts";

/*
 * Seite eines Mitarbeiters neben dem Formular: ab wann geänderte Lohndaten gelten, ihr Verlauf und die Aktionen zum
 * Beenden, Wiedereinstellen und Löschen.
 */

type Mitarbeiter = NonNullable<Awaited<ReturnType<typeof getMitarbeiter>>>;
type Aktion = ReturnType<typeof useAction>;

export type Geltung = { art: "ab" | "berichtigen"; monat: string };

/** Vorschlag: nach der letzten festgeschriebenen Abrechnung; ohne eine gibt es noch nichts, was gegolten hat */
export function vorgeschlageneGeltung(letzteAbrechnung: string | null): Geltung {
  const jetzt = currentMonth();
  const letzte = letzteAbrechnung === null ? null : parseMonth(letzteAbrechnung);
  if (!letzte) return { art: "berichtigen", monat: formatMonthValue(jetzt.year, jetzt.month) };
  return { art: "ab", monat: letzte.month === 12 ? formatMonthValue(letzte.year + 1, 1) : formatMonthValue(letzte.year, letzte.month + 1) };
}

/** Erscheint über „Speichern“, sobald sich Lohndaten geändert haben */
export function GiltAb({ m, werte, geltung, onChange }: { m: Mitarbeiter; werte: LohnWerte; geltung: Geltung; onChange: (neu: Geltung) => void }) {
  const geaendert = aenderungen(m.lohnwerte, werte);
  if (geaendert.length === 0) return null;
  const letzte = m.letzteAbrechnung;
  const abgerechnet = letzte !== null && (geltung.art === "berichtigen" || geltung.monat <= letzte);
  return (
    <div className="form-section">
      <Optionsfelder
        label={`Ab wann gilt die Änderung (${geaendert.map((a) => a.name).join(", ")})?`}
        options={[
          { value: "ab", label: "Ab einem Monat" },
          { value: "berichtigen", label: "Schon bisher, es war falsch eingetragen" },
        ]}
        value={geltung.art}
        onChange={(art) => onChange({ ...geltung, art })}
      />
      {geltung.art === "ab" && (
        <div className="form-row cols-2">
          <Field label="Gilt ab">
            {(control) => <MonthPicker {...control} value={geltung.monat} min={m.eintritt.slice(0, 7)} onChange={(monat) => onChange({ ...geltung, monat })} />}
          </Field>
        </div>
      )}
      {(abgerechnet || werte.art !== m.lohnwerte.art) && (
        <div className="banner" role="note">
          {abgerechnet && (
            <span>
              Bis {formatMonthLabel(letzte)} ist abgerechnet. Festgeschriebene Abrechnungen bleiben, wie sie sind; soll die Änderung dort gelten, stornierst du
              sie danach auf der Lohnseite.
            </span>
          )}
          {werte.art !== m.lohnwerte.art && (
            <span>Der Wechsel der Beschäftigung braucht eine Ab- und eine Anmeldung bei der Sozialversicherung; das SV-Meldeportal führt sie dann auf.</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Verlauf der Lohndaten, neueste zuerst; eine eingetragene Änderung lässt sich zurücknehmen */
export function LohndatenVerlauf({ m, aktion, neuLaden }: { m: Mitarbeiter; aktion: Aktion; neuLaden: () => Promise<void> }) {
  const loeschen = useServerFn(loescheLohndatenFn);
  const [fragen, setFragen] = useState<string | null>(null);
  if (m.fassungen.length < 2) return null;
  const monat = (gueltigAb: string) => formatMonthLabel(gueltigAb.slice(0, 7));
  const zeilen = m.fassungen.map((f, i) => ({ ...f, geaendert: i === 0 ? null : aenderungen(m.fassungen[i - 1]!.werte, f.werte) })).reverse();
  return (
    <section className="card stack" aria-labelledby="lohndaten-verlauf">
      <h2 id="lohndaten-verlauf" style={{ margin: 0 }}>
        Verlauf der Lohndaten
      </h2>
      <ul className="lohn-verlauf">
        {zeilen.map((z) => (
          <li key={z.id}>
            <div>
              <strong>Ab {monat(z.gueltigAb)}</strong>
              {z.geaendert ? (
                <ul>
                  {z.geaendert.map((a) => (
                    <li key={a.name}>
                      {a.name}: {a.vorher} → {a.nachher}
                    </li>
                  ))}
                  {z.geaendert.length === 0 && <li>Wie davor</li>}
                </ul>
              ) : (
                <p className="small muted">Angaben seit dem Eintritt</p>
              )}
            </div>
            {z.geaendert && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={aktion.busy} onClick={() => setFragen(z.id)}>
                Zurücknehmen<span className="visually-hidden"> ab {monat(z.gueltigAb)}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={fragen !== null}
        title={`Änderung ab ${monat(zeilen.find((z) => z.id === fragen)?.gueltigAb ?? "")} zurücknehmen?`}
        confirmLabel="Zurücknehmen"
        danger
        onConfirm={() =>
          void aktion.run(async () => {
            await loeschen({ data: { id: m.id, fassungId: fragen! } });
            await neuLaden();
          }, "Änderung zurückgenommen.")
        }
        onClose={() => setFragen(null)}
      >
        <p>Ab diesem Monat gelten wieder die Angaben davor. Festgeschriebene Abrechnungen bleiben, wie sie sind.</p>
      </ConfirmDialog>
    </section>
  );
}

function DatumDialog({
  title,
  label,
  hint,
  wert,
  min,
  grund,
  submitLabel,
  busy,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  hint: string;
  wert: string;
  min: string;
  /** Vorhandener Grund; ohne ihn fragt der Dialog keinen */
  grund?: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (tag: string, grund: string) => void;
  onClose: () => void;
}) {
  const [tag, setTag] = useState(wert);
  const [warum, setWarum] = useState(grund ?? "");
  function absenden(event: FormEvent) {
    event.preventDefault();
    onSubmit(tag, warum);
  }
  return (
    <FormDialog open title={title} onClose={onClose} gesperrt={busy}>
      <form noValidate onSubmit={nachPruefung(absenden)}>
        <Field label={label} hint={hint}>
          {(control) => <DatumFeld {...control} value={tag} min={min} onChange={setTag} required />}
        </Field>
        {grund !== undefined && (
          <Field label="Grund (optional)" hint="Etwa Kündigung oder Ende der Befristung; nur für deine Unterlagen">
            {(control) => <input {...control} value={warum} onChange={(e) => setWarum(e.target.value)} maxLength={200} autoComplete="off" />}
          </Field>
        )}
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {submitLabel}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

export function MitarbeiterAktionen({ m, aktion, neuLaden }: { m: Mitarbeiter; aktion: Aktion; neuLaden: () => Promise<void> }) {
  const navigate = useNavigate();
  const router = useRouter();
  const beenden = useServerFn(beendeBeschaeftigungFn);
  const einstellen = useServerFn(wiedereinstellenFn);
  const loeschen = useServerFn(loescheMitarbeiterFn);
  const [dialog, setDialog] = useState<"beenden" | "einstellen" | "loeschen" | null>(null);
  const name = `${m.vorname} ${m.nachname}`;
  const zu = () => setDialog(null);
  return (
    <>
      <MoreActionsMenu
        label={`Weitere Aktionen für ${name}`}
        items={[
          { key: "beenden", label: m.austritt ? "Ende der Beschäftigung ändern" : "Beschäftigung beenden", onSelect: () => setDialog("beenden") },
          ...(m.austritt ? [{ key: "einstellen", label: "Wieder einstellen", onSelect: () => setDialog("einstellen") }] : []),
          {
            key: "loeschen",
            label: "Mitarbeiter löschen",
            danger: true,
            trenner: true,
            disabled: !m.loeschbar,
            ...(m.loeschbar ? {} : { hinweis: "Geht nicht mehr, es gibt Abrechnungen oder Unterlagen" }),
            onSelect: () => setDialog("loeschen"),
          },
        ]}
      />
      {dialog === "beenden" && (
        <DatumDialog
          title={`Beschäftigung von ${name} beenden`}
          label="Letzter Tag"
          hint="Endet sie mitten im Monat, rechnet OpenBuch diesen Monat noch nicht ab"
          wert={m.austritt ?? ""}
          min={m.eintritt}
          grund={m.angaben?.austrittsgrund ?? ""}
          submitLabel="Ende eintragen"
          busy={aktion.busy}
          onClose={zu}
          onSubmit={(austritt, grund) =>
            void aktion
              .run(
                async () => {
                  await beenden({ data: { id: m.id, austritt, grund } });
                  await neuLaden();
                },
                `Ende der Beschäftigung am ${formatDate(austritt)} eingetragen.`,
              )
              .finally(zu)
          }
        />
      )}
      {dialog === "einstellen" && m.austritt && (
        <DatumDialog
          title={`${name} wieder einstellen`}
          label="Neuer Eintritt"
          hint="Legt eine neue Beschäftigung mit eigener Personalnummer an; die Angaben übernimmt sie von der früheren"
          wert=""
          min={m.austritt}
          submitLabel="Wieder einstellen"
          busy={aktion.busy}
          onClose={zu}
          onSubmit={(eintritt) =>
            void aktion
              .run(async () => {
                const { id } = await einstellen({ data: { id: m.id, eintritt } });
                await navigate({ to: "/lohn/mitarbeiter/$id", params: { id } });
              })
              .finally(zu)
          }
        />
      )}
      <ConfirmDialog
        open={dialog === "loeschen"}
        title={`${name} löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() =>
          void aktion.run(async () => {
            await loeschen({ data: m.id });
            await navigate({ to: "/lohn" });
            await router.invalidate();
          })
        }
        onClose={zu}
      >
        <p>Es gibt noch keine Abrechnung und keine Meldung. Die Stammdaten verschwinden und lassen sich nicht zurückholen.</p>
      </ConfirmDialog>
    </>
  );
}
