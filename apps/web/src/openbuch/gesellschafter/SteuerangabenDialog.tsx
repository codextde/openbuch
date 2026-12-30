import { type Cents, formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveSteuerangabenFn } from "../../server/functions/gesellschafter-steuer.ts";
import type { Steuerzeile } from "./Steuertabelle.tsx";

type Feld = "ergaenzungsergebnis" | "ergaenzungskapital" | "verrechenbar" | "haftungGenutzt" | "ausgeglichen";

const alsText = (cent: Cents | null | undefined) => (cent == null ? "" : formatEuro(cent).replace(/[^\d,.−-]/g, ""));
/** Leer heißt: nichts eingetragen; undefined: kein Betrag */
const gelesen = (text: string): Cents | null | undefined => (text.trim() === "" ? null : (parseEuro(text) ?? undefined));

/** Ergänzungsbilanz und, bei Kommanditisten, der Stand aus dem letzten Feststellungsbescheid */
export function SteuerangabenDialog({
  zeile,
  year,
  onClose,
  onDone,
}: {
  zeile: Steuerzeile;
  year: number;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveSteuerangabenFn);
  const { busy, notice, run } = useAction();
  const { angaben, verlust } = zeile;
  const [werte, setWerte] = useState<Record<Feld, string>>({
    ergaenzungsergebnis: alsText(angaben?.ergaenzungsergebnis),
    ergaenzungskapital: alsText(angaben?.ergaenzungskapital),
    verrechenbar: alsText(angaben?.verrechenbar),
    haftungGenutzt: alsText(angaben?.haftungGenutzt),
    ausgeglichen: alsText(angaben?.ausgeglichen),
  });
  const pruefe = (feld: Feld, negativ: boolean) => {
    const cent = gelesen(werte[feld]);
    if (cent === undefined) return "Betrag wie 1.250,00 eintragen oder leer lassen.";
    return !negativ && cent !== null && cent < 0 ? "Den Betrag ohne Minus eintragen." : null;
  };
  const { form, error, check } = useSubmitCheck({
    ergaenzungsergebnis: pruefe("ergaenzungsergebnis", true),
    ergaenzungskapital: pruefe("ergaenzungskapital", true),
    verrechenbar: pruefe("verrechenbar", false),
    haftungGenutzt: pruefe("haftungGenutzt", false),
    ausgeglichen: pruefe("ausgeglichen", false),
  });
  const feld = (name: Feld, label: string, hint: string) => (
    <Field label={`${label} (optional)`} hint={hint} error={error(name)}>
      {(control) => (
        <input {...control} className="num" inputMode="decimal" value={werte[name]} onChange={(e) => setWerte((w) => ({ ...w, [name]: e.target.value }))} />
      )}
    </Field>
  );
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const cent = (f: Feld) => gelesen(werte[f]) ?? null;
    void run(async () => {
      await speichern({
        data: {
          year,
          partnerNumber: zeile.number,
          ergaenzungsergebnis: cent("ergaenzungsergebnis"),
          ergaenzungskapital: cent("ergaenzungskapital"),
          verrechenbar: cent("verrechenbar"),
          haftungGenutzt: cent("haftungGenutzt"),
          ausgeglichen: cent("ausgeglichen"),
        },
      });
      await onDone();
    }).then((gut) => gut && onClose());
  }
  const titel = `Angaben zu ${zeile.name} ${year}`;
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <p className="small muted" style={{ margin: 0 }}>
          Diese Beträge stehen nicht in den Büchern der Gesellschaft. Eine Ergänzungsbilanz gibt es etwa nach dem Kauf eines Anteils.
        </p>
        <div className="form-row cols-2">
          {feld("ergaenzungsergebnis", "Ergebnis der Ergänzungsbilanz (€)", "Mehrabschreibungen mit Minus.")}
          {feld("ergaenzungskapital", "Kapital der Ergänzungsbilanz (€)", `Stand am Ende von ${year}.`)}
        </div>
        {verlust && (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Stand zu Beginn von {year} aus dem Feststellungsbescheid. Leer gelassen, rechnet OpenBuch ab dem ersten Jahr mit Bilanz.
            </p>
            {feld("verrechenbar", "Verrechenbarer Verlust (€)", "Verluste, die nur künftige Gewinne aus dieser Beteiligung mindern (§ 15a Abs. 4 EStG).")}
            <div className="form-row cols-2">
              {feld(
                "haftungGenutzt",
                "Schon wegen Haftung ausgeglichen (€)",
                "Nach § 15a Abs. 1 Satz 2 EStG. Der Betrag gilt auch in den Folgejahren als genutzt.",
              )}
              {feld("ausgeglichen", "Ausgeglichene Verluste (€)", "Aus den zehn Vorjahren, abzüglich späterer Gewinne.")}
            </div>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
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
