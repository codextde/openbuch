import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { blendeAusFn, blendeEinFn, getBuchhaltungAb, setzeBuchhaltungAbFn } from "../../server/functions/bank-ausblenden.ts";
import type { Detail } from "./-bank-daten.ts";
import { type Sammelergebnis, umsaetzeText } from "./-bank-sammel.ts";
import type { Zuordnung } from "./-bank-zuordnung-zustand.ts";

/* Umsätze ausblenden, wieder einblenden und „Buchhaltung ab“ je Konto */

const GRUENDE = ["Doppelt vorhanden", "In anderer Buchhaltung gebucht", "Nur eine Testzahlung"];

/** Fragt nach dem Grund; `onAusblenden` bekommt den Aufruf und meldet selbst */
export function AusblendenDialog({
  ids,
  onAusblenden,
  onClose,
}: {
  ids: string[];
  onAusblenden: (aktion: () => Promise<Sammelergebnis>) => void;
  onClose: () => void;
}) {
  const ausblenden = useServerFn(blendeAusFn);
  const [grund, setGrund] = useState("");
  const { form, check } = useSubmitCheck({}, { feldregeln: true });
  const vorschlaege = useId();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    onAusblenden(() => ausblenden({ data: { transactionIds: ids, grund } }));
    onClose();
  }
  return (
    <FormDialog open title={ids.length === 1 ? "Umsatz ausblenden" : `${umsaetzeText(ids.length)} ausblenden`} onClose={onClose}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          Ausgeblendetes steht nicht mehr unter „Offen“ und bekommt keine Vorschläge. Gebucht wird nichts: Eine private Zahlung vom Geschäftskonto buchst du
          besser als privat. Auf einem Geschäftskonto nennt die Vorprüfung die ausgeblendeten Umsätze weiter mit Grund.
        </p>
        <Field label="Grund">
          {(control) => <input {...control} required maxLength={300} list={vorschlaege} value={grund} onChange={(e) => setGrund(e.target.value)} />}
        </Field>
        <datalist id={vorschlaege}>
          {GRUENDE.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Ausblenden
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Am gewählten Umsatz: Menüpunkt mit Dialog oder, wenn er schon ausgeblendet ist, der Hinweis */
export function useAusblenden(z: Zuordnung): { punkte: ActionMenuItem[]; bereich: ReactNode } {
  const [offen, setOffen] = useState(false);
  const { ausgeblendet } = z.detail;
  if (ausgeblendet) return { punkte: [], bereich: <AusgeblendetHinweis z={z} ausgeblendet={ausgeblendet} /> };
  const { tx } = z;
  return {
    punkte: tx.open === tx.amount ? [{ key: "ausblenden", icon: "eye-off", label: "Ausblenden …", disabled: z.busy, onSelect: () => setOffen(true) }] : [],
    bereich: offen && <AusblendenDialog ids={[tx.id]} onAusblenden={(aktion) => void z.run(() => nurOhneFehler(aktion()))} onClose={() => setOffen(false)} />,
  };
}

/** Warum der Umsatz ausgeblendet ist und der Weg zurück */
function AusgeblendetHinweis({ z, ausgeblendet }: { z: Zuordnung; ausgeblendet: NonNullable<Detail["ausgeblendet"]> }) {
  const einblenden = useServerFn(blendeEinFn);
  return (
    <p className="small beleg-dazu-offen">
      <span>
        Ausgeblendet{ausgeblendet.am && ` am ${formatDate(ausgeblendet.am)}`}: {ausgeblendet.grund}
      </span>
      <button
        type="button"
        className="btn btn-sm"
        disabled={z.busy}
        onClick={() => void z.run(() => nurOhneFehler(einblenden({ data: { transactionIds: [z.tx.id] } })))}
      >
        Wieder einblenden
      </button>
    </p>
  );
}

/** Ein einzelner Umsatz: Der Grund, aus dem es nicht ging, steht als Fehler am Panel */
async function nurOhneFehler(aufruf: Promise<Sammelergebnis>): Promise<void> {
  const { fehler } = await aufruf;
  if (fehler[0]) throw new Error(fehler[0].grund);
}

/** „Buchhaltung ab“: ältere, ganz offene Umsätze des Kontos zählen nicht mehr als offen */
export function BuchhaltungAbDialog({ konto, onClose }: { konto: { id: string; name: string }; onClose: () => void }) {
  const laden = useServerFn(getBuchhaltungAb);
  const setzen = useServerFn(setzeBuchhaltungAbFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [stand, setStand] = useState<{ ab: string | null; davor: number } | null>(null);
  const [ab, setAb] = useState("");
  const [geaendert, setGeaendert] = useState(false);
  const { form, check } = useSubmitCheck({}, { feldregeln: true });
  useEffect(() => {
    const lauf = { gilt: true };
    void laden({ data: { bankAccountId: konto.id, vorschau: ab || null } }).then((neu) => {
      if (!lauf.gilt) return;
      setStand(neu);
      if (!geaendert && neu.ab) setAb(neu.ab);
    });
    return () => {
      lauf.gilt = false;
    };
  }, [laden, konto.id, ab, geaendert]);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await setzen({ data: { bankAccountId: konto.id, ab: ab || null } });
      await router.invalidate();
    }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title={`Beginn der Buchhaltung: ${konto.name}`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          Buchst du erst ab einem bestimmten Tag mit OpenBuch, stehen offene Umsätze davor nicht mehr in der Liste „Offen“. Gelöscht wird nichts: Unter
          „Ausgeblendet“ findest du sie, und zuordnen kannst du sie weiter.
        </p>
        <Field label="Buchhaltung ab (optional)">
          {(control) => (
            <DatumFeld
              {...control}
              value={ab}
              onChange={(wert) => {
                setGeaendert(true);
                setAb(wert);
              }}
            />
          )}
        </Field>
        {ab && stand && (
          <p className="small muted" role="status" style={{ margin: 0 }}>
            {stand.davor === 0
              ? "Davor liegt kein offener Umsatz."
              : `Davor ${stand.davor === 1 ? "liegt ein offener Umsatz" : `liegen ${stand.davor} offene Umsätze`}.`}
          </p>
        )}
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
