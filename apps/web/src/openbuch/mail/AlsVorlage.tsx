import { MAIL_DEFAULT_CHOICE_NAME, MAIL_PLACEHOLDERS, MAIL_TEMPLATE_KINDS, textZuVorlage } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { asCombobox, PlaceholderField } from "../../components/PlaceholderField.tsx";
import { Select } from "../../components/Select.tsx";
import { errorMessage } from "../../lib/format.ts";
import { placeholderGroups } from "../../lib/placeholders.ts";
import { useIstInhaber } from "../rechte/use-recht.tsx";
import type { getMailDraft } from "../../server/functions/invoice-mail.ts";
import { saveAlsVorlage } from "../../server/functions/openbuch-mail.ts";

type Auswahl = Awaited<ReturnType<typeof getMailDraft>>["templates"][number];
const NEU = "neu";
const STANDARD = "standard";

/**
 * „Als Vorlage übernehmen“ unter dem Text der E-Mail: Aus den Werten des Belegs werden wieder Platzhalter, und vor dem Speichern
 * steht der Text so da, wie die Vorlage ihn bekommt.
 */
export function AlsVorlage({ choices, gewaehlt, subject, body }: { choices: Auswahl[]; gewaehlt: string | null; subject: string; body: string }) {
  const [offen, setOffen] = useState(false);
  const [notiz, setNotiz] = useState<string | null>(null);
  const inhaber = useIstInhaber();
  const quelle = choices.find((c) => c.id === gewaehlt) ?? choices[0];
  if (!quelle || !inhaber) return null;
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div>
        <button type="button" className="link-button" disabled={!subject.trim() || !body.trim()} onClick={() => setOffen(true)}>
          Als Vorlage übernehmen …
        </button>
      </div>
      {notiz && (
        <p className="small muted" role="status" style={{ margin: 0 }}>
          {notiz}
        </p>
      )}
      <FormDialog open={offen} title="Als Vorlage übernehmen" onClose={() => setOffen(false)}>
        <Formular
          quelle={quelle}
          choices={choices}
          text={textZuVorlage({ subject, body }, quelle.aus, quelle, quelle.aus.werte)}
          onClose={() => setOffen(false)}
          onSaved={(name) => {
            setOffen(false);
            setNotiz(`Vorlage „${name}“ gespeichert. Beim nächsten Versand steht sie zur Wahl.`);
          }}
        />
      </FormDialog>
    </div>
  );
}

function Formular({
  quelle,
  choices,
  text,
  onClose,
  onSaved,
}: {
  quelle: Auswahl;
  choices: Auswahl[];
  text: { subject: string; body: string };
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const speichern = useServerFn(saveAlsVorlage);
  const [subject, setSubject] = useState(text.subject);
  const [body, setBody] = useState(text.body);
  const [ziel, setZiel] = useState(NEU);
  const [name, setName] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { kind, language } = quelle.aus;
  const platzhalter = placeholderGroups(MAIL_PLACEHOLDERS[MAIL_TEMPLATE_KINDS[kind].group]);
  const benannte = choices.flatMap((c) => (c.id ? [{ value: c.id, label: c.name }] : []));

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFehler(null);
    try {
      const wohin = ziel === NEU ? { art: "neu" as const, name } : ziel === STANDARD ? { art: "standard" as const } : { art: "vorhanden" as const, id: ziel };
      await speichern({ data: { kind, language, subject, body, ziel: wohin } });
      onSaved(ziel === NEU ? name.trim() : ziel === STANDARD ? MAIL_DEFAULT_CHOICE_NAME : benannte.find((b) => b.value === ziel)!.label);
    } catch (error) {
      setFehler(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={onSubmit} noValidate>
      <p className="small muted" style={{ marginBottom: 0 }}>
        Name, Beträge und Daten dieses Belegs sind durch Platzhalter ersetzt. Prüf, ob der Text auch für andere Kunden passt.
      </p>
      <Field label="Speichern als">
        {(control) => (
          <Select
            {...control}
            value={ziel}
            options={[
              { value: NEU, label: "Neue Vorlage" },
              { value: STANDARD, label: `${MAIL_DEFAULT_CHOICE_NAME} für ${MAIL_TEMPLATE_KINDS[kind].label}`, description: "ersetzt den bisherigen Text" },
              ...benannte.map((b) => ({ ...b, description: "ersetzt den bisherigen Text" })),
            ]}
            onChange={setZiel}
          />
        )}
      </Field>
      {ziel === NEU && (
        <Field label="Name" hint="Erscheint beim Versand in der Auswahl, etwa „Wartung“">
          {(control) => <input {...control} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />}
        </Field>
      )}
      <PlaceholderField label="Betreff" placeholders={platzhalter} value={subject}>
        {(control) => <input {...asCombobox(control)} value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} />}
      </PlaceholderField>
      <PlaceholderField label="Text" placeholders={platzhalter} value={body}>
        {(control) => <textarea {...control} value={body} maxLength={5000} rows={10} onChange={(e) => setBody(e.target.value)} />}
      </PlaceholderField>
      {fehler && (
        <div className="banner banner-danger" role="alert">
          {fehler}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Vorlage speichern
        </button>
      </div>
    </form>
  );
}
