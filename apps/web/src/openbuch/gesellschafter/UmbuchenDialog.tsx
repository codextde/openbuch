import { formatEuro, parseEuro, stellenName } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bucheKapitalUmFn } from "../../server/functions/gesellschafter-kapital.ts";
import type { KapitalZeile } from "./KontenKarte.tsx";

const STELLEN = ["fest", "variabel", "verlust", "darlehen", "ausstehend"] as const;
type Stelle = (typeof STELLEN)[number];

/** Guthaben zwischen zwei Konten desselben Gesellschafters verschieben */
export function UmbuchenDialog({ zeile, tag, onClose, onDone }: { zeile: KapitalZeile; tag: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const buchen = useServerFn(bucheKapitalUmFn);
  const { busy, notice, run } = useAction();
  const { gesellschafter: g, konten } = zeile;
  // Offen ist meist die eingezahlte Einlage: Sie steht auf dem Konto der Einlagen und gehört auf die ausstehende
  const eingang: Stelle = g.role === "teilhafter" ? "darlehen" : "variabel";
  const offen = Math.min(-(konten.ausstehend?.ende ?? 0), konten[eingang]?.ende ?? 0);
  const [von, setVon] = useState<Stelle>(eingang);
  const [nach, setNach] = useState<Stelle>(offen > 0 ? "ausstehend" : "fest");
  const [datum, setDatum] = useState(tag);
  const [betrag, setBetrag] = useState(offen > 0 ? formatEuro(offen).replace(/[^\d,.]/g, "") : "");
  const [text, setText] = useState("");
  const cent = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    date: datum ? null : "Wähle den Tag.",
    amount: cent !== null && cent > 0 ? null : "Betrag wie 10.000,00 eintragen.",
    nach: von === nach ? "Wähle zwei verschiedene Konten." : null,
  });
  const titel = `Kapital von ${g.name} umbuchen`;
  const wahl = (label: string, wert: Stelle, setze: (s: Stelle) => void, hint: string, fehler?: string) => (
    <Field label={label} hint={hint} error={fehler}>
      {(control) => (
        <select {...control} value={wert} onChange={(e) => setze(e.target.value as Stelle)}>
          {STELLEN.map((s) => (
            <option key={s} value={s}>
              {stellenName(s, g.role)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await buchen({ data: { partnerNumber: g.number, date: datum, von, nach, amount: cent!, text } });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <div className="form-row cols-2">
          {wahl("Von", von, setVon, "Dieses Konto nimmt ab.")}
          {wahl("Nach", nach, setNach, "Dieses Konto nimmt zu, eine ausstehende Einlage wird kleiner.", error("nach"))}
        </div>
        <div className="form-row cols-2">
          <Field label="Datum" error={error("date")}>
            {(control) => <DatumFeld {...control} value={datum} onChange={setDatum} />}
          </Field>
          <Field label="Betrag (€)" error={error("amount")}>
            {(control) => <input {...control} className="num" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
          </Field>
        </div>
        <Field label="Buchungstext (optional)">
          {(control) => <input {...control} value={text} maxLength={200} placeholder="Umbuchung Kapital" onChange={(e) => setText(e.target.value)} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Umbuchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
