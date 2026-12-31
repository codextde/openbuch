import { kalenderjahr, monatsgrenzen } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { formatMonthLabel, formatMonthValue } from "../../lib/month-picker.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheVortragFn, saveVortragFn } from "../../server/functions/lohn-umstieg.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import {
  type Vortrag,
  vortragGruppen,
  type VortragKey,
  vortragLesen,
  type VortragPerson,
  type VortragTexte,
  vortragTexte,
  vortragTitel,
  vorschlagTage,
  VORSORGE_KEYS,
} from "./vortrag.ts";

/** Werte eines Jahres aus dem bisherigen Programm; `monat` ist der letzte dort abgerechnete Monat */
export function VortragDialog({ person, vortrag, monat, onClose }: { person: VortragPerson; vortrag: Vortrag | null; monat: string; onClose: () => void }) {
  const [bis, setBis] = useState(vortrag?.bisMonat ? formatMonthValue(vortrag.jahr, vortrag.bisMonat) : monat);
  const jahr = kalenderjahr(`${bis}-01`);
  const bisMonat = Number(bis.slice(5));
  const betriebsrente = person.betriebsrente === true || VORSORGE_KEYS.some((key) => vortrag?.werte[key] !== undefined);
  const gruppen = vortragGruppen({ ...person, betriebsrente }, bisMonat, jahr);
  const [texte, setTexte] = useState<VortragTexte>(() => (vortrag ? vortragTexte(vortrag) : { svTage: String(vorschlagTage(person, jahr, bisMonat)) }));
  const [bescheinigung, setBescheinigung] = useState(vortrag?.bescheinigung ?? "gemeinsam");
  const [systemwechsel, setSystemwechsel] = useState(true);
  const { werte, fehler } = vortragLesen(texte, gruppen);
  const wahl = person.nachElstam && bisMonat < 12;
  const meldet = vortrag === null && person.art !== "ggf" && bisMonat < 12;
  const dialog = useVortragSpeichern(vortrag, onClose);
  const pruefung = useSubmitCheck(fehler);

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    dialog.speichern({
      vortrag: { employeeId: person.id, jahr, art: "system", bisMonat, bescheinigung: wahl ? bescheinigung : "gemeinsam", werte },
      systemwechsel: meldet && systemwechsel,
    });
  }
  const monatWechseln = (neu: string) => {
    const [vorher, danach] = [bis, neu].map((m) => String(vorschlagTage(person, kalenderjahr(`${m}-01`), Number(m.slice(5)))));
    // Ein selbst eingetragener Wert bleibt stehen
    if (texte.svTage === vorher) setTexte({ ...texte, svTage: danach! });
    setBis(neu);
  };
  const eingabe = (key: VortragKey) => ({
    value: texte[key] ?? "",
    onChange: (e: { target: { value: string } }) => setTexte({ ...texte, [key]: e.target.value }),
    inputMode: "decimal" as const,
    autoComplete: "off",
  });

  return (
    <FormDialog open title="Werte aus dem bisherigen Programm" onClose={onClose} gesperrt={dialog.busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {person.name}. Trag die Summen seit {person.eintritt.startsWith(String(jahr)) ? "dem Eintritt" : "Januar"} ein.
          {bisMonat < 12 && " Leere Beträge zählen als 0."}
        </p>
        <Field label="Letzter dort abgerechneter Monat">
          {(control) => <MonthPicker {...control} value={bis} min={person.eintritt.slice(0, 7)} onChange={monatWechseln} disabled={vortrag !== null} />}
        </Field>
        {gruppen.map((g) => (
          <fieldset key={g.titel} className="vortrag-gruppe">
            <legend>{g.titel}</legend>
            <p className="small muted">{g.text}</p>
            <div className="form-row cols-2">
              {g.felder.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint} error={pruefung.error(f.key)}>
                  {(control) => <input {...control} {...eingabe(f.key)} placeholder={f.einheit === "euro" && !f.pflicht ? "0,00" : undefined} />}
                </Field>
              ))}
            </div>
          </fieldset>
        ))}
        {wahl && (
          <Field
            label="Lohnsteuerbescheinigung"
            hint={
              bescheinigung === "gemeinsam"
                ? "Hat das bisherige Programm auch Beträge zu anderen Zeilen, etwa Kurzarbeitergeld, Mutterschaftsgeld oder Fahrtkosten, wähl zwei Bescheinigungen."
                : `Die Monate bis ${formatMonthLabel(bis)} bescheinigt das bisherige Programm. Das geht, wenn sich die Werte nicht übernehmen lassen.`
            }
          >
            {(control) => (
              <select {...control} value={bescheinigung} onChange={(e) => setBescheinigung(e.target.value as "gemeinsam" | "getrennt")}>
                <option value="gemeinsam">Eine für das ganze Jahr, mit diesen Werten</option>
                <option value="getrennt">Zwei, je Programm eine</option>
              </select>
            )}
          </Field>
        )}
        {meldet && (
          <label className="checkbox">
            <input type="checkbox" checked={systemwechsel} onChange={(e) => setSystemwechsel(e.target.checked)} />
            <span>
              Das bisherige Programm meldet zum {formatDate(monatsgrenzen(jahr, bisMonat).letzter)} mit Grund 36 ab. OpenBuch bereitet dann die Anmeldung mit
              Grund 13 vor.
            </span>
          </label>
        )}
        <DialogKnoepfe dialog={dialog} vortrag={vortrag} onClose={onClose} />
      </form>
    </FormDialog>
  );
}

/** Arbeitslohn früherer Arbeitgeber im Jahr des Eintritts oder bei anderen nach dem Austritt, für die Steuer auf Einmalzahlungen */
export function LohnBeiAnderenDialog({
  art,
  person,
  vortrag,
  jahr,
  onClose,
}: {
  art: Exclude<Vortrag["art"], "system">;
  person: VortragPerson;
  vortrag: Vortrag | null;
  jahr: number;
  onClose: () => void;
}) {
  const gruppen = vortragGruppen({ ...person, art: "ggf", privat: false }, 1, jahr).map((g) => ({
    ...g,
    felder: g.felder.filter((f) => f.key === "arbeitslohn"),
  }));
  const [texte, setTexte] = useState<VortragTexte>(() => (vortrag ? vortragTexte(vortrag) : {}));
  const { werte, fehler } = vortragLesen(texte, gruppen);
  const dialog = useVortragSpeichern(vortrag, onClose);
  const pruefung = useSubmitCheck(fehler);

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    dialog.speichern({ vortrag: { employeeId: person.id, jahr, art, werte } });
  }

  return (
    <FormDialog open title={vortragTitel({ art, jahr, bisMonat: null })} onClose={onClose} gesperrt={dialog.busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {person.name}. Davon hängt die Steuer auf Einmalzahlungen ab, etwa Weihnachtsgeld.
        </p>
        <Field
          label="Bruttoarbeitslohn in Euro"
          hint={
            art === "vorarbeitgeber"
              ? "Zeile 3 der Lohnsteuerbescheinigung, 0 ohne früheren Arbeitgeber"
              : "Voraussichtlich bis Dezember, nach Angabe der Person, 0 ohne weiteren Lohn"
          }
          error={pruefung.error("arbeitslohn")}
        >
          {(control) => (
            <input
              {...control}
              value={texte.arbeitslohn ?? ""}
              onChange={(e) => setTexte({ arbeitslohn: e.target.value })}
              inputMode="decimal"
              autoComplete="off"
            />
          )}
        </Field>
        <DialogKnoepfe dialog={dialog} vortrag={vortrag} onClose={onClose} />
      </form>
    </FormDialog>
  );
}

type Eingabe = Parameters<typeof saveVortragFn>[0]["data"];

function useVortragSpeichern(vortrag: Vortrag | null, onClose: () => void) {
  const router = useRouter();
  const speichern = useServerFn(saveVortragFn);
  const loeschen = useServerFn(loescheVortragFn);
  const { busy, notice, run } = useAction();
  const danach = (aktion: () => Promise<unknown>) =>
    void run(async () => {
      await aktion();
      await router.invalidate({ sync: true });
      onClose();
    });
  return {
    busy,
    notice,
    speichern: (data: Eingabe) => danach(() => speichern({ data })),
    loeschen: () => vortrag && danach(() => loeschen({ data: { id: vortrag.id } })),
  };
}

function DialogKnoepfe({ dialog, vortrag, onClose }: { dialog: ReturnType<typeof useVortragSpeichern>; vortrag: Vortrag | null; onClose: () => void }) {
  return (
    <>
      <NoticeBanner notice={dialog.notice} />
      <div className="actions">
        {vortrag && (
          <button type="button" className="btn btn-danger" disabled={dialog.busy} onClick={dialog.loeschen}>
            Löschen
          </button>
        )}
        <button type="button" className="btn" disabled={dialog.busy} onClick={onClose}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={dialog.busy}>
          Speichern
        </button>
      </div>
    </>
  );
}
