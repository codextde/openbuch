import { BEDINGUNG_PLATZHALTER, bedingungssatzProblem, type Belegbedingung, type Zahlungsbedingung, zahlungsbedingungSchema } from "@haben/core";
import { bedingungBeispiel } from "@haben/dokumente/zahlungsbedingung";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { PlaceholderField } from "../../components/PlaceholderField.tsx";
import { parseSkontoRows, SkontoFields, toSkontoRows } from "../../components/SkontoFields.tsx";
import { placeholderGroups } from "../../lib/placeholders.ts";
import { useHeute } from "../../lib/heute.ts";
import { beiEingabe } from "../../lib/bei-eingabe.ts";
import { useAction } from "../../lib/use-action.ts";
import { saveZahlungsbedingung } from "../../server/functions/openbuch-zahlungsbedingungen.ts";

/** Anlegen und Ändern einer Zahlungsbedingung, in den Einstellungen und aus einem Beleg heraus */
export function ZahlungsbedingungDialog({
  bedingung,
  onClose,
  onSaved,
}: {
  /** null = neu; mit leerer `id` ein Vorschlag, der erst mit dem Speichern entsteht */
  bedingung: Belegbedingung | null;
  onClose: () => void;
  onSaved: (gespeichert: Belegbedingung) => Promise<void> | void;
}) {
  const speichern = useServerFn(saveZahlungsbedingung);
  const { busy, notice, run } = useAction();
  const titel = bedingung?.id ? "Zahlungsbedingung ändern" : "Neue Zahlungsbedingung";
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <BedingungFormular
        start={bedingung}
        busy={busy}
        meldung={<NoticeBanner notice={notice} />}
        onClose={onClose}
        onSubmit={(werte) => void run(async () => onSaved(await speichern({ data: { id: bedingung?.id ?? null, bedingung: werte } })))}
      />
    </FormDialog>
  );
}

type Fehler = Partial<Record<"name" | "paymentTermDays" | "skonto" | "textDe" | "textEn", string>>;

const PLATZHALTER = placeholderGroups(BEDINGUNG_PLATZHALTER);
const SAETZE = [
  { feld: "textDe", sprache: "de", label: "Eigener Satz (Deutsch)" },
  { feld: "textEn", sprache: "en", label: "Eigener Satz (Englisch)" },
] as const;

function BedingungFormular({
  start,
  busy,
  meldung,
  onClose,
  onSubmit,
}: {
  start: Belegbedingung | null;
  busy: boolean;
  meldung: ReactNode;
  onClose: () => void;
  onSubmit: (werte: Zahlungsbedingung) => void;
}) {
  const [name, setName] = useState(start?.name ?? "");
  const [tage, setTage] = useState(String(start?.paymentTermDays ?? 14));
  const [skontoRows, setSkontoRows] = useState(() => toSkontoRows(start?.skonto ?? []));
  const [texte, setTexte] = useState({ textDe: start?.textDe ?? "", textEn: start?.textEn ?? "" });
  const [versucht, setVersucht] = useState(false);
  const skonto = parseSkontoRows(skontoRows);
  const werte = { name, paymentTermDays: /^\d+$/.test(tage.trim()) ? Number(tage) : Number.NaN, skonto: skonto.stufen, ...texte };
  const fehler = pruefe(werte, skonto.valid);
  const zeige = (feld: keyof Fehler) => (versucht ? fehler[feld] : undefined);

  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Der Dialog öffnet sich auch aus Formularen heraus, und React reicht das Ereignis durch das Portal weiter
    event.stopPropagation();
    setVersucht(true);
    if (Object.keys(fehler).length === 0) return onSubmit(werte);
    const formular = event.currentTarget;
    requestAnimationFrame(() => formular.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }

  return (
    <form noValidate onSubmit={absenden} {...beiEingabe((event) => event.stopPropagation())}>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <div className="form-row cols-2">
          <Field label="Name" hint="Steht in der Auswahl, nicht auf dem Beleg." error={zeige("name")}>
            {(control) => (
              <input {...control} value={name} maxLength={60} required autoFocus placeholder="z. B. 30 Tage netto" onChange={(e) => setName(e.target.value)} />
            )}
          </Field>
          <Field label="Zahlungsziel in Tagen" hint="0 = sofort fällig" error={zeige("paymentTermDays")}>
            {(control) => <input {...control} value={tage} inputMode="numeric" required onChange={(e) => setTage(e.target.value)} />}
          </Field>
        </div>
        <SkontoFields id="bedingung-skonto" rows={skontoRows} onChange={setSkontoRows} problem={zeige("skonto") ?? null} />
        {SAETZE.map(({ feld, sprache, label }) => (
          <PlaceholderField
            key={feld}
            label={label}
            placeholders={PLATZHALTER}
            warnUnknown={false}
            value={texte[feld]}
            error={zeige(feld) ?? (bedingungssatzProblem(texte[feld], skonto.stufen.length) || undefined)}
            hint={<Beispiel bedingung={werte} sprache={sprache} gueltig={!fehler.paymentTermDays && !fehler.skonto && !fehler[feld]} />}
          >
            {(control) => (
              <textarea
                {...control}
                rows={2}
                maxLength={400}
                value={texte[feld]}
                placeholder="Leer = der übliche Satz"
                onChange={(e) => setTexte((prev) => ({ ...prev, [feld]: e.target.value.replace(/[\r\n]+/g, " ") }))}
              />
            )}
          </PlaceholderField>
        ))}
      </fieldset>
      {meldung}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

function pruefe(werte: Zahlungsbedingung, skontoLesbar: boolean): Fehler {
  const ergebnis = zahlungsbedingungSchema.safeParse(werte);
  const fehler: Fehler = {};
  for (const issue of ergebnis.success ? [] : ergebnis.error.issues) {
    const feld = issue.path[0] as keyof Fehler;
    fehler[feld] ??= feld === "paymentTermDays" && Number.isNaN(werte.paymentTermDays) ? "Trag die Tage als ganze Zahl ein." : issue.message;
  }
  return skontoLesbar ? fehler : { ...fehler, skonto: "Gib je Stufe einen Satz, z. B. 2, und eine Frist in Tagen an." };
}

/** Was auf dem Blatt steht, für eine Rechnung über 1.190 € von heute und für ein Angebot */
function Beispiel({ bedingung, sprache, gueltig }: { bedingung: Zahlungsbedingung; sprache: "de" | "en"; gueltig: boolean }) {
  const heute = useHeute();
  if (!gueltig) return null;
  const { rechnung, angebot } = bedingungBeispiel(bedingung, sprache, heute);
  return (
    <span className="bedingung-beispiel" aria-live="polite">
      <span>
        <b>Rechnung:</b> {rechnung}
      </span>
      <span>
        <b>Angebot:</b> {angebot}
      </span>
    </span>
  );
}
