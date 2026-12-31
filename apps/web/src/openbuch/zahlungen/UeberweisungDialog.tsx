import { amountError, compactIban, formatDecimal, ibanProblem, isValidBic, parseEuro, UEBERWEISUNGSZWECK_MAX, zweckAusfuellen } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { ContactCombobox, type ContactChoice } from "../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { errorMessage } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getKontaktZahlungsziele, getZahlungsformular, pruefeZahlungszielFn, speichereFreieUeberweisungFn } from "../../server/functions/zahlungen.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { bankZurIban, brauchtBic } from "./art.ts";

/** Was im Formular steht; Betrag als Text */
export interface UeberweisungEingabe {
  id: string | null;
  empfaenger: string;
  contactId: string;
  iban: string;
  bic: string;
  betrag: string;
  faellig: string;
  zweck: string;
  notiz: string;
  /** Gehört zum Lohn: sieht nur, wer das Recht dazu hat */
  lohn: boolean;
}

export const LEERE_UEBERWEISUNG: UeberweisungEingabe = {
  id: null,
  empfaenger: "",
  contactId: "",
  iban: "",
  bic: "",
  betrag: "",
  faellig: "",
  zweck: "",
  notiz: "",
  lohn: false,
};

/** Fehler je Feld, dieselben Regeln wie `freieUeberweisungSchema` am Server */
export function ueberweisungFehler(e: UeberweisungEingabe) {
  const cent = parseEuro(e.betrag);
  return {
    empfaenger: e.empfaenger.trim() === "" ? "Gib den Empfänger ein." : null,
    iban: e.iban.trim() === "" ? "Gib die IBAN ein." : ibanProblem(e.iban),
    bic: brauchtBic(e.iban) && !isValidBic(e.bic) ? "Außerhalb des EWR braucht die Überweisung die BIC, 8 oder 11 Zeichen." : null,
    betrag: cent === null || cent <= 0 ? amountError("einen Betrag über 0") : null,
    zweck: e.zweck.length > UEBERWEISUNGSZWECK_MAX ? `Kürze den Verwendungszweck auf ${UEBERWEISUNGSZWECK_MAX} Zeichen.` : null,
  };
}

type Formular = Awaited<ReturnType<typeof getZahlungsformular>>;
type Ziele = NonNullable<Awaited<ReturnType<typeof getKontaktZahlungsziele>>>["ziele"];

export function UeberweisungDialog({
  vorgabe,
  titel,
  heute,
  onClose,
  onDone,
}: {
  vorgabe: UeberweisungEingabe;
  titel: string;
  heute: string;
  onClose: () => void;
  onDone: (meldung: string) => Promise<unknown>;
}) {
  const laden = useServerFn(getZahlungsformular);
  const zieleLaden = useServerFn(getKontaktZahlungsziele);
  const speichern = useServerFn(speichereFreieUeberweisungFn);
  const { busy, notice, setNotice, run } = useAction();
  const [formular, setFormular] = useState<Formular | null>(null);
  const [ziele, setZiele] = useState<Ziele>([]);
  const [eingabe, setEingabe] = useState(vorgabe);
  const [merken, setMerken] = useState(false);
  const { form, error, check } = useSubmitCheck(ueberweisungFehler(eingabe));
  const warnung = useZielwarnung(eingabe);
  const siehtLohn = useRecht("lohn", "lesen");
  const setze = (teil: Partial<UeberweisungEingabe>) => setEingabe((bisher) => ({ ...bisher, ...teil }));
  const unbekannt =
    eingabe.contactId !== "" && ibanProblem(eingabe.iban) === null && eingabe.iban !== "" && !ziele.some((z) => z.iban === compactIban(eingabe.iban));

  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => {
    laden()
      .then(setFormular)
      .catch((fehler) => setNotice({ tone: "danger", text: errorMessage(fehler) }));
    if (vorgabe.contactId) {
      zieleLaden({ data: { contactId: vorgabe.contactId } })
        .then((k) => setZiele(k?.ziele ?? []))
        .catch(() => undefined);
    }
  }, []);

  /** Der Kontakt bringt Name und bevorzugte IBAN mit */
  function kontaktWaehlen(contactId: string) {
    setze({ contactId });
    setZiele([]);
    if (!contactId) return;
    void run(async () => {
      const kontakt = await zieleLaden({ data: { contactId } });
      if (!kontakt) return;
      setZiele(kontakt.ziele);
      const [erstes] = kontakt.ziele;
      setze({ empfaenger: erstes?.empfaenger ?? kontakt.name, iban: ibanAnzeige(erstes?.iban ?? ""), bic: erstes?.bic ?? "" });
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const { id, contactId, betrag, faellig, bic, ...rest } = eingabe;
    void run(async () => {
      await speichern({
        data: {
          ...rest,
          id,
          bic: brauchtBic(rest.iban) ? bic : "",
          contactId: contactId || null,
          betrag: parseEuro(betrag)!,
          faellig: faellig || null,
          imKontaktSpeichern: merken && unbekannt,
        },
      });
      await onDone(id ? "Überweisung geändert." : "Überweisung vorbereitet.");
    });
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        {formular && formular.vorlagen.length > 0 && !vorgabe.id && (
          <VorlageWahl vorlagen={formular.vorlagen} heute={heute} faellig={eingabe.faellig} onWahl={setze} />
        )}
        <Empfaengerfelder
          kontakte={formular?.kontakte ?? []}
          eingabe={eingabe}
          ziele={ziele}
          setze={setze}
          kontaktWaehlen={kontaktWaehlen}
          error={error}
          warnung={warnung}
        />
        {unbekannt && (
          <label className="checkbox">
            <input type="checkbox" checked={merken} onChange={(e) => setMerken(e.target.checked)} />
            IBAN im Kontakt speichern
          </label>
        )}
        <div className="form-row cols-2">
          <Field label="Betrag in €" error={error("betrag")}>
            {(control) => (
              <input
                {...control}
                required
                inputMode="decimal"
                className="num"
                autoComplete="off"
                value={eingabe.betrag}
                onChange={(e) => setze({ betrag: e.target.value })}
              />
            )}
          </Field>
          <Field label="Fällig am (optional)">
            {(control) => <DatumFeld {...control} value={eingabe.faellig} onChange={(faellig) => setze({ faellig })} />}
          </Field>
        </div>
        <Zweckfeld wert={eingabe.zweck} onChange={(zweck) => setze({ zweck })} error={error("zweck")} />
        <Field label="Notiz (optional)" hint="Nur für dich, steht nicht auf der Überweisung">
          {(control) => <input {...control} maxLength={500} autoComplete="off" value={eingabe.notiz} onChange={(e) => setze({ notiz: e.target.value })} />}
        </Field>
        {siehtLohn && (
          <label className="checkbox">
            <input type="checkbox" checked={eingabe.lohn} onChange={(e) => setze({ lohn: e.target.checked })} />
            <span>
              Gehört zum Lohn
              <span className="field-hint" style={{ display: "block" }}>
                Nur wer das Recht „Lohn“ hat, sieht diese Überweisung. Geht sie auf das Konto einer angestellten Person, gilt das immer.
              </span>
            </span>
          </label>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {vorgabe.id ? "Speichern" : "Vorbereiten"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Eine Vorlage füllt das Formular; ihre Platzhalter richten sich nach dem Fälligkeitstag */
function VorlageWahl(props: { vorlagen: Formular["vorlagen"]; heute: string; faellig: string; onWahl: (teil: Partial<UeberweisungEingabe>) => void }) {
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  return (
    <Field label="Vorlage (optional)">
      {(control) => (
        <Select
          {...control}
          value={gewaehlt}
          placeholder="Vorlage wählen …"
          options={props.vorlagen.map((v) => ({ value: v.id, label: v.name, description: v.empfaenger }))}
          onChange={(id) => {
            const vorlage = props.vorlagen.find((v) => v.id === id)!;
            setGewaehlt(id);
            props.onWahl(ausVorlage(vorlage, props.faellig, props.heute));
          }}
        />
      )}
    </Field>
  );
}

export const ausVorlage = (v: Formular["vorlagen"][number], faellig: string, heute: string): Partial<UeberweisungEingabe> => ({
  empfaenger: v.empfaenger,
  contactId: v.contactId ?? "",
  iban: ibanAnzeige(v.iban),
  bic: v.bic,
  zweck: zweckAusfuellen(v.zweck, faellig || heute, heute).slice(0, UEBERWEISUNGSZWECK_MAX),
  ...(v.betrag !== null && { betrag: formatDecimal(v.betrag) }),
});

function Empfaengerfelder(props: {
  kontakte: ContactChoice[];
  eingabe: UeberweisungEingabe;
  ziele: Ziele;
  setze: (teil: Partial<UeberweisungEingabe>) => void;
  kontaktWaehlen: (contactId: string) => void;
  error: (feld: "empfaenger" | "iban" | "bic") => string | undefined;
  warnung: string | null;
}) {
  const { eingabe, ziele, setze, error } = props;
  const bank = bankZurIban(eingabe.iban);
  return (
    <>
      <Field label="Empfänger" hint="Kontakt suchen oder einen Namen eintippen" error={error("empfaenger")}>
        {(control) => (
          <ContactCombobox
            {...control}
            // Überweisen kann man auch an Kunden, etwa eine Erstattung
            contacts={props.kontakte.map((k) => ({ ...k, isSupplier: true }))}
            contactId={eingabe.contactId}
            rolle="lieferant"
            required
            placeholder="Name des Empfängers"
            freitext={{
              value: eingabe.empfaenger,
              onInput: (empfaenger) => setze({ empfaenger: empfaenger.slice(0, 70), ...(empfaenger === "" && { contactId: "" }) }),
            }}
            onChoose={props.kontaktWaehlen}
          />
        )}
      </Field>
      {ziele.length > 1 && (
        <Field label="Bankverbindung">
          {(control) => (
            <Select
              {...control}
              value={compactIban(eingabe.iban) || null}
              placeholder="Andere IBAN"
              options={ziele.map((z) => ({ value: z.iban, label: ibanAnzeige(z.iban), ...(z.bezeichnung && { description: z.bezeichnung }) }))}
              onChange={(iban) => {
                const ziel = ziele.find((z) => z.iban === iban)!;
                setze({ iban: ibanAnzeige(ziel.iban), bic: ziel.bic, empfaenger: ziel.empfaenger });
              }}
            />
          )}
        </Field>
      )}
      <Field label="IBAN" hint={bank || undefined} error={error("iban")}>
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
      {props.warnung && (
        <p className="banner banner-danger" role="alert" style={{ margin: 0 }}>
          {props.warnung}
        </p>
      )}
      {brauchtBic(eingabe.iban) && (
        <Field label="BIC" hint="Für Länder außerhalb des EWR nötig, auch deine Anschrift aus den Firmendaten geht mit" error={error("bic")}>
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
    </>
  );
}

export function Zweckfeld({ wert, onChange, error, hint }: { wert: string; onChange: (zweck: string) => void; error?: string | undefined; hint?: string }) {
  return (
    <Field label="Verwendungszweck" hint={`${hint ? `${hint}. ` : ""}${wert.length} von ${UEBERWEISUNGSZWECK_MAX} Zeichen`} error={error}>
      {(control) => (
        <textarea {...control} rows={2} maxLength={UEBERWEISUNGSZWECK_MAX} value={wert} onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} />
      )}
    </Field>
  );
}

/** Sperrliste, frisch geänderte IBAN und ein bekannter Name mit fremder IBAN, sobald eine gültige IBAN dasteht */
export function useZielwarnung({ iban, contactId, empfaenger }: Pick<UeberweisungEingabe, "iban" | "contactId" | "empfaenger">): string | null {
  const pruefen = useServerFn(pruefeZahlungszielFn);
  const [warnung, setWarnung] = useState<{ zu: string; text: string | null }>({ zu: "", text: null });
  const zu = ibanProblem(iban) === null && iban.trim() !== "" ? `${compactIban(iban)} ${contactId} ${empfaenger.trim()}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `zu` steht für IBAN, Kontakt und Namen
  useEffect(() => {
    if (!zu) return;
    const abbruch = { ja: false };
    // Erst nach einer Tipppause: Der Name ändert sich mit jedem Zeichen
    const pause = setTimeout(() => {
      pruefen({ data: { iban, contactId: contactId || null, empfaenger } })
        .then(({ sperre, hinweise }) => {
          if (!abbruch.ja) setWarnung({ zu, text: sperre ? `${sperre}. Überweisen lässt sich dorthin nicht.` : hinweise.join(" ") || null });
        })
        // Ohne Antwort prüft der Server beim Erzeugen
        .catch(() => undefined);
    }, 300);
    return () => {
      abbruch.ja = true;
      clearTimeout(pause);
    };
  }, [zu]);
  return warnung.zu === zu ? warnung.text : null;
}
