import { amountError, formatDecimal, ibanProblem, isValidBic, parseEuro, ueberweisungsPlatzhalter, UEBERWEISUNGSZWECK_MAX } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { speichereVorlageFn } from "../../server/functions/zahlungen.ts";
import { bankZurIban, brauchtBic } from "./art.ts";
import { Zweckfeld } from "./UeberweisungDialog.tsx";

export interface VorlageEingabe {
  id: string | null;
  name: string;
  empfaenger: string;
  contactId: string | null;
  iban: string;
  bic: string;
  betrag: string;
  zweck: string;
}

export const LEERE_VORLAGE: VorlageEingabe = { id: null, name: "", empfaenger: "", contactId: null, iban: "", bic: "", betrag: "", zweck: "" };

/** Vorlage aus einer vorbereiteten oder erzeugten Überweisung */
export const vorlageAus = (z: {
  empfaenger: string;
  iban: string | null;
  bic: string;
  betrag: number;
  zweck: string;
  contactId?: string | null;
}): VorlageEingabe => ({
  id: null,
  name: z.empfaenger,
  empfaenger: z.empfaenger,
  contactId: z.contactId ?? null,
  iban: ibanAnzeige(z.iban ?? ""),
  bic: z.bic,
  betrag: formatDecimal(z.betrag),
  zweck: z.zweck,
});

/** Fehler je Feld, dieselben Regeln wie `vorlageSchema` am Server */
export function vorlageFehler(e: VorlageEingabe) {
  const cent = parseEuro(e.betrag);
  return {
    name: e.name.trim() === "" ? "Gib der Vorlage einen Namen." : null,
    empfaenger: e.empfaenger.trim() === "" ? "Gib den Empfänger ein." : null,
    iban: e.iban.trim() === "" ? "Gib die IBAN ein." : ibanProblem(e.iban),
    bic: brauchtBic(e.iban) && !isValidBic(e.bic) ? "Außerhalb des EWR braucht die Überweisung die BIC, 8 oder 11 Zeichen." : null,
    betrag: e.betrag.trim() !== "" && (cent === null || cent <= 0) ? amountError("einen Betrag über 0", undefined, { optional: true }) : null,
  };
}

export function VorlageDialog({
  vorlage,
  heute,
  onClose,
  onDone,
}: {
  vorlage: VorlageEingabe;
  heute: string;
  onClose: () => void;
  onDone: (meldung: string) => Promise<unknown>;
}) {
  const speichern = useServerFn(speichereVorlageFn);
  const { busy, notice, run } = useAction();
  const [eingabe, setEingabe] = useState(vorlage);
  const { form, error, check } = useSubmitCheck(vorlageFehler(eingabe));
  const setze = (teil: Partial<VorlageEingabe>) => setEingabe({ ...eingabe, ...teil });
  const titel = vorlage.id ? "Vorlage ändern" : "Neue Vorlage";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const { betrag, bic, ...rest } = eingabe;
    void run(async () => {
      await speichern({ data: { ...rest, bic: brauchtBic(rest.iban) ? bic : "", betrag: betrag.trim() === "" ? null : parseEuro(betrag)! } });
      await onDone("Vorlage gespeichert.");
    });
  }

  const textfeld = (feld: "name" | "empfaenger", label: string, hint?: string) => (
    <Field label={label} hint={hint} error={error(feld)}>
      {(control) => (
        <input
          {...control}
          required
          maxLength={feld === "name" ? 80 : 70}
          autoComplete="off"
          value={eingabe[feld]}
          onChange={(e) => setze({ [feld]: e.target.value })}
        />
      )}
    </Field>
  );
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        {textfeld("name", "Name der Vorlage", "Etwa „Miete Büro“")}
        {textfeld("empfaenger", "Empfänger")}
        <Field label="IBAN" hint={bankZurIban(eingabe.iban) || undefined} error={error("iban")}>
          {(control) => (
            <IbanInput
              {...control}
              className="mono"
              required
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={eingabe.iban}
              onChange={(iban) => setze({ iban })}
            />
          )}
        </Field>
        {brauchtBic(eingabe.iban) && (
          <Field label="BIC" error={error("bic")}>
            {(control) => (
              <input
                {...control}
                className="mono"
                required
                maxLength={11}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={eingabe.bic}
                onChange={(e) => setze({ bic: e.target.value.toUpperCase() })}
              />
            )}
          </Field>
        )}
        <Field label="Betrag in € (optional)" hint="Leer trägst du ihn jedes Mal ein" error={error("betrag")}>
          {(control) => (
            <input
              {...control}
              inputMode="decimal"
              className="num"
              autoComplete="off"
              value={eingabe.betrag}
              onChange={(e) => setze({ betrag: e.target.value })}
            />
          )}
        </Field>
        <Zweckfeld wert={eingabe.zweck} onChange={(zweck) => setze({ zweck })} />
        <div className="zahlung-platzhalter">
          <span className="small muted">Einfügen:</span>
          {ueberweisungsPlatzhalter(heute, heute).map((p) => (
            <button
              key={p.name}
              type="button"
              className="chip"
              title={`Ergibt heute „${p.wert}“`}
              disabled={eingabe.zweck.length + p.zeichen.length + 1 > UEBERWEISUNGSZWECK_MAX}
              onClick={() => setze({ zweck: `${eingabe.zweck}${eingabe.zweck === "" || eingabe.zweck.endsWith(" ") ? "" : " "}${p.zeichen}` })}
            >
              {p.zeichen}
            </button>
          ))}
        </div>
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
