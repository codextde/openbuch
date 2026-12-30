import { type ErstattungVorgabe, formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { antragVerrechnetFn, antragZuruecknehmenFn, vermerkeAntragFn } from "../../server/functions/lohn-erstattung.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { BetragFeld } from "../lohn/BetragFeld.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import type { ErstattungDetail } from "./typen.ts";

interface Props {
  stand: ErstattungDetail;
  fortgezahlt: number;
  vorgabe: ErstattungVorgabe;
  betrag: number;
}

/** Antrag vermerken und, was danach kommt */
export function AntragKarte(props: Props) {
  const darf = useRecht("lohn");
  const { antrag } = props.stand;
  if (!antrag) return darf ? <Vermerken {...props} /> : null;
  return <Gestellt stand={props.stand} antrag={antrag} darf={darf} />;
}

const WEGE = [
  { value: "ueberweisung", label: "Überweisung" },
  { value: "gutschrift", label: "Verrechnung mit den Beiträgen" },
] as const;

function Vermerken({ stand, fortgezahlt, vorgabe, betrag }: Props) {
  const router = useRouter();
  const vermerken = useServerFn(vermerkeAntragFn);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(stand.heute);
  const [weg, setWeg] = useState<(typeof WEGE)[number]["value"]>("ueberweisung");
  const [abweichend, setAbweichend] = useState(0);
  const pruefung = useSubmitCheck({ am: !am ? "Trag den Tag ein." : am > stand.heute ? "Der Tag liegt in der Zukunft." : null });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      const { regel, pauschalsatz, satz, begrenzt } = vorgabe;
      await vermerken({
        data: {
          ...{ abwesenheitId: stand.abwesenheitId, monat: stand.monat, beantragtAm: am, fortgezahlt, regel, pauschalsatz, satz, begrenzt },
          betrag: abweichend || null,
          gutschrift: weg === "gutschrift",
        },
      });
      await router.invalidate({ sync: true });
    });
  }
  return (
    <section className="card stack" aria-labelledby="vermerken-heading">
      <h2 id="vermerken-heading" style={{ margin: 0 }}>
        Antrag gestellt?
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Vermerke ihn, wenn du die Werte im SV-Meldeportal abgeschickt hast. OpenBuch bucht dann {formatEuro(abweichend || betrag)} als Forderung an{" "}
        {stand.kasse.name} und erkennt den Eingang auf dem Konto.
      </p>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <div className="form-row cols-2">
          <Field label="Beantragt am" error={pruefung.error("am")}>
            {(control) => <DatumFeld {...control} value={am} min={stand.von} max={stand.heute} onChange={setAm} required />}
          </Field>
          <BetragFeld label="Anderer Betrag (optional)" value={abweichend} onChange={setAbweichend} hint="Nur wenn die Kasse etwas anderes erstattet" />
        </div>
        <Optionsfelder label="Wie das Geld kommt" options={WEGE} value={weg} onChange={setWeg} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Antrag vermerken
          </button>
        </div>
      </form>
    </section>
  );
}

function Gestellt({ stand, antrag, darf }: { stand: ErstattungDetail; antrag: NonNullable<ErstattungDetail["antrag"]>; darf: boolean }) {
  const router = useRouter();
  const zurueck = useServerFn(antragZuruecknehmenFn);
  const { busy, notice, run } = useAction();
  const [dialog, setDialog] = useState<"verrechnet" | "zurueck" | null>(null);
  const offen = stand.status === "beantragt";
  return (
    <section className="card stack" aria-labelledby="gestellt-heading">
      <h2 id="gestellt-heading" style={{ margin: 0 }}>
        Antrag vom {formatDate(antrag.beantragtAm)}
      </h2>
      <p style={{ margin: 0 }}>
        {antrag.verrechnetAm
          ? `${formatEuro(antrag.betrag)} am ${formatDate(antrag.verrechnetAm)} mit den Beiträgen verrechnet.`
          : offen
            ? `${stand.kasse.name} schuldet dir ${formatEuro(antrag.betrag)}.`
            : `${formatEuro(antrag.betrag)} sind eingegangen.`}
      </p>
      {offen && (
        <p className="small muted" style={{ margin: 0 }}>
          Kommt das Geld aufs Konto, ordne es im <Link to="/bank">Bankabgleich</Link> als „Erstattung der Krankenkasse“ zu. Lehnt die Kasse ab oder zahlt sie
          einen anderen Betrag, nimm den Antrag zurück und vermerke ihn neu.
        </p>
      )}
      <NoticeBanner notice={notice} />
      {darf && (
        <div className="actions">
          {offen && (
            <button type="button" className="btn" disabled={busy} onClick={() => setDialog("verrechnet")}>
              Mit Beiträgen verrechnet
            </button>
          )}
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDialog("zurueck")}>
            Antrag zurücknehmen
          </button>
        </div>
      )}
      {dialog === "verrechnet" && <VerrechnetDialog stand={stand} antrag={antrag} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === "zurueck"}
        title={`Antrag vom ${formatDate(antrag.beantragtAm)} zurücknehmen?`}
        confirmLabel="Antrag zurücknehmen"
        danger
        onConfirm={() =>
          void run(async () => {
            await zurueck({ data: antrag.id });
            await router.invalidate({ sync: true });
          })
        }
        onClose={() => setDialog(null)}
      >
        <p>
          OpenBuch bucht die Forderung über {formatEuro(antrag.betrag)} wieder aus. Bei der Krankenkasse ändert das nichts.
          {!offen &&
            !antrag.verrechnetAm &&
            " Das eingegangene Geld bleibt gebucht: Vermerkst du den richtigen Betrag neu, bleibt übrig, was die Kasse zurückbekommt."}
        </p>
      </ConfirmDialog>
    </section>
  );
}

function VerrechnetDialog({ stand, antrag, onClose }: { stand: ErstattungDetail; antrag: { id: string; beantragtAm: string }; onClose: () => void }) {
  const router = useRouter();
  const verrechnen = useServerFn(antragVerrechnetFn);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(stand.heute);
  const pruefung = useSubmitCheck({ am: !am ? "Trag den Tag ein." : am > stand.heute ? "Der Tag liegt in der Zukunft." : null });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await verrechnen({ data: { id: antrag.id, am } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title="Mit Beiträgen verrechnet" onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          Die Erstattung mindert dann, was du {stand.kasse.name} an Beiträgen zu zahlen hast.
        </p>
        <Field label="Gutgeschrieben am" error={pruefung.error("am")}>
          {(control) => <DatumFeld {...control} value={am} min={antrag.beantragtAm} max={stand.heute} onChange={setAm} required />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Verrechnung buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
