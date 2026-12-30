import { type MailLanguage, SERIENMAIL_PLATZHALTER } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { asCombobox, PlaceholderField } from "../../components/PlaceholderField.tsx";
import type { RecurringValues } from "../../components/RecurringForm.tsx";
import type { TeilProps } from "../../components/RecurringFormParts.tsx";
import type { ParsedLine } from "../../components/RecurringLines.tsx";
import { recurringPreviewInput } from "../../components/recurring-preview-input.ts";
import { Select } from "../../components/Select.tsx";
import { errorMessage } from "../../lib/format.ts";
import { placeholderGroups } from "../../lib/placeholders.ts";
import { renderSerienmail } from "../../server/functions/recurring.ts";
import type { Serienmail } from "../../server/modules/rechnungen/index.ts";
import type { Mailauswahl } from "./angaben.ts";

const STANDARD = "standard";
const TEXT = "text";
const PLATZHALTER = placeholderGroups(SERIENMAIL_PLATZHALTER);

/** „Text der E-Mail“ unter „Am Termin“: die Standardvorlage, eine benannte oder ein eigener Text, dazu die Vorschau der nächsten */
export function SerienMail({
  v: { mail },
  set,
  error,
  language,
  auswahl,
  werte,
  parsed,
}: TeilProps & {
  /** Sprache des Kunden: Nur Vorlagen in ihr stehen zur Wahl */
  language: MailLanguage;
  auswahl: Mailauswahl;
  /** Stand des Formulars für die Vorschau; null, solange daraus keine nächste Rechnung entsteht */
  werte: RecurringValues | null;
  parsed: readonly ParsedLine[];
}) {
  const onChange = (neu: Serienmail | null) => set({ mail: neu });
  const [vorschau, setVorschau] = useState(false);
  const benannte = auswahl.benannte.filter((t) => t.language === language);
  const verwaist = mail?.art === "vorlage" && !benannte.some((t) => t.id === mail.id) ? mail.id : null;
  const waehlen = (wert: string) =>
    onChange(wert === STANDARD ? null : wert === TEXT ? { art: "text", ...auswahl.standard[language] } : { art: "vorlage", id: wert });
  return (
    <>
      <Field
        label="Text der E-Mail"
        hint="Fehlt am Termin ein Wert für einen Platzhalter, sendet OpenBuch nichts und meldet es an der Vorlage."
        error={error("mailVorlage") ?? (verwaist ? "Diese Vorlage gibt es in der Sprache des Kunden nicht. Wähle eine andere." : undefined)}
        style={{ gridColumn: "1 / -1" }}
      >
        {(control) => (
          <Select
            {...control}
            name="mailVorlage"
            value={mail === null ? STANDARD : mail.art === "text" ? TEXT : mail.id}
            options={[
              { value: STANDARD, label: "Standardvorlage", description: "Aus Einstellungen › E-Mail-Versand" },
              ...benannte.map(({ id, name }) => ({ value: id, label: name })),
              ...(verwaist ? [{ value: verwaist, label: "Vorlage nicht mehr da" }] : []),
              { value: TEXT, label: "Eigener Text", description: "Nur für diese wiederkehrende Rechnung" },
            ]}
            onChange={waehlen}
          />
        )}
      </Field>
      {mail?.art === "text" && <EigenerText mail={mail} onChange={onChange} error={error} />}
      <div style={{ gridColumn: "1 / -1" }}>
        <button type="button" className="btn" disabled={!werte} onClick={() => setVorschau(true)}>
          Vorschau der E-Mail
        </button>
      </div>
      <FormDialog open={vorschau} title="E-Mail zur nächsten Rechnung" onClose={() => setVorschau(false)}>
        {werte && <Vorschau eingabe={{ ...recurringPreviewInput(werte, parsed), mail }} onClose={() => setVorschau(false)} />}
      </FormDialog>
    </>
  );
}

type Eigener = Extract<Serienmail, { art: "text" }>;

function EigenerText({ mail, onChange, error }: { mail: Eigener; onChange: (mail: Serienmail) => void; error: (key: string) => string | undefined }) {
  return (
    <>
      <PlaceholderField label="Betreff" placeholders={PLATZHALTER} value={mail.subject} error={error("mailSubject")} style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <input
            {...asCombobox(control)}
            name="mailSubject"
            value={mail.subject}
            maxLength={300}
            onChange={(e) => onChange({ ...mail, subject: e.target.value })}
          />
        )}
      </PlaceholderField>
      <PlaceholderField label="Text" placeholders={PLATZHALTER} value={mail.body} error={error("mailBody")} style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <textarea {...control} name="mailBody" value={mail.body} maxLength={5000} rows={8} onChange={(e) => onChange({ ...mail, body: e.target.value })} />
        )}
      </PlaceholderField>
    </>
  );
}

type Eingabe = Parameters<typeof renderSerienmail>[0]["data"];

function Vorschau({ eingabe, onClose }: { eingabe: Eingabe; onClose: () => void }) {
  const laden = useServerFn(renderSerienmail);
  const [ergebnis, setErgebnis] = useState<Awaited<ReturnType<typeof renderSerienmail>> | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Der Dialog liegt über dem Formular: Was er zeigt, ist der Stand beim Öffnen
  const [stand] = useState(eingabe);
  useEffect(() => {
    laden({ data: stand })
      .then(setErgebnis)
      .catch((error: unknown) => setFehler(errorMessage(error)));
  }, [laden, stand]);
  return (
    <div className="form-dialog-message" style={{ overflow: "auto", overflowWrap: "anywhere", paddingTop: 0 }} aria-live="polite">
      {(fehler ?? ergebnis?.problem) && (
        <div className="banner banner-danger" role="alert">
          {fehler ?? ergebnis?.problem}
        </div>
      )}
      {ergebnis?.hinweis && <div className="banner banner-warn">{ergebnis.hinweis}</div>}
      {ergebnis && (
        <>
          <p className="small muted" style={{ margin: 0 }}>
            {ergebnis.to ? `An ${ergebnis.to}` : "Der Kunde hat keine E-Mail-Adresse."}
          </p>
          <p style={{ margin: 0 }}>
            <strong>{ergebnis.subject}</strong>
          </p>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{ergebnis.body}</p>
        </>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>
    </div>
  );
}
