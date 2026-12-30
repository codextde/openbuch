import { MAIL_TEMPLATE_KINDS, type MailLanguage, type MailTemplateKind } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { ContactCombobox } from "../../components/ContactCombobox.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { errorMessage, formatSize } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { getMailVorschau, getVorlagenDateien, removeVorlagenDateiFn, uploadMailDateien } from "../../server/functions/openbuch-mail.ts";

type Daten = Awaited<ReturnType<typeof getVorlagenDateien>>;

interface Vorlage {
  kind: MailTemplateKind;
  language: MailLanguage;
  /** Kennung der benannten Vorlage, null für die Vorgabe */
  templateId: string | null;
}

/** Anhänge der offenen Vorlage und ihre Vorschau mit einem Kunden, unter Betreff und Text in der Karte „E-Mail-Vorlagen“ */
export function VorlagenExtras({
  vorlage,
  gespeichert,
  mitAnhaengen,
  text,
}: {
  vorlage: Vorlage;
  /** Eine neue benannte Vorlage bekommt Anhänge erst, wenn es sie gibt */
  gespeichert: boolean;
  /** Anhänge gelten für alle Marken; an der Vorlage eines Markenprofils stehen sie deshalb nicht */
  mitAnhaengen: boolean;
  text: { subject: string; body: string };
}) {
  const laden = useServerFn(getVorlagenDateien);
  const [daten, setDaten] = useState<Daten | null>(null);
  const [vorschau, setVorschau] = useState(false);
  const neuLaden = useCallback(
    () =>
      laden()
        .then(setDaten)
        .catch(() => setDaten(null)),
    [laden],
  );
  useEffect(() => void neuLaden(), [neuLaden]);
  return (
    <>
      {mitAnhaengen && <Anhaenge vorlage={vorlage} gespeichert={gespeichert} dateien={daten?.dateien ?? []} neuLaden={neuLaden} />}
      <div>
        <button type="button" className="btn" disabled={!daten} onClick={() => setVorschau(true)}>
          Vorschau
        </button>
      </div>
      <FormDialog open={vorschau} title="Vorschau der E-Mail" onClose={() => setVorschau(false)}>
        <Vorschau vorlage={vorlage} text={text} kunden={daten?.kunden ?? []} onClose={() => setVorschau(false)} />
      </FormDialog>
    </>
  );
}

function Anhaenge({
  vorlage,
  gespeichert,
  dateien,
  neuLaden,
}: {
  vorlage: Vorlage;
  gespeichert: boolean;
  dateien: Daten["dateien"];
  neuLaden: () => Promise<void>;
}) {
  const upload = useServerFn(uploadMailDateien);
  const entfernen = useServerFn(removeVorlagenDateiFn);
  const action = useAction();
  const [weg, setWeg] = useState<Daten["dateien"][number] | null>(null);
  const { kind, language, templateId } = vorlage;
  const { general } = MAIL_TEMPLATE_KINDS[kind];
  const eigene = dateien.filter((d) => d.kind === kind && d.language === language && d.templateId === templateId);
  // Was ohnehin mitgeht: die der Art, bei einer Unterart auch die der allgemeinen Vorlage
  const geerbt = dateien.filter(
    (d) => d.language === language && d.templateId === null && (d.kind === general || (templateId !== null && d.kind === kind)) && !eigene.includes(d),
  );

  const hochladen = (files: File[]) =>
    action.run(async () => {
      const formular = new FormData();
      formular.append("kind", kind);
      formular.append("language", language);
      formular.append("templateId", templateId ?? "");
      for (const file of files) formular.append("files", file);
      const fehler = (await upload({ data: formular })).flatMap((d) => d.error ?? []);
      await neuLaden();
      if (fehler.length > 0) throw new Error(fehler.join(" "));
    });

  return (
    <fieldset className="stack" style={{ gap: 8, border: 0, margin: 0, padding: 0 }}>
      <legend className="small" style={{ padding: 0, marginBottom: 4 }}>
        Anhänge
      </legend>
      {eigene.length > 0 && (
        <ul className="stack" style={{ gap: 8, listStyle: "none", margin: 0, padding: 0 }}>
          {eigene.map((d) => (
            <li key={d.id} className="history-row">
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <NewTabLink href={`/api/versanddatei/${d.id}`}>{d.filename}</NewTabLink> <span className="small muted">({formatSize(d.size)})</span>
              </span>
              <button type="button" className="link-button" disabled={action.busy} aria-label={`${d.filename} entfernen`} onClick={() => setWeg(d)}>
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      {gespeichert ? (
        <div className="actions">
          <UploadButton
            multiple
            accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
            disabled={action.busy}
            inputLabel="Anhänge der Vorlage"
            onFiles={hochladen}
          >
            Anhang hinzufügen
          </UploadButton>
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Speichere die neue Vorlage, dann bekommt sie auch Anhänge.
        </p>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        {templateId === null ? "Gehen mit jeder E-Mail dieser Art und Sprache mit" : "Gehen mit, wenn du diese Vorlage wählst"}; beim Versand lassen sie sich
        abwählen. PDF, JPEG oder PNG.
        {geerbt.length > 0 && ` Dazu ${geerbt.map((d) => d.filename).join(", ")}.`}
      </p>
      <NoticeBanner notice={action.notice} />
      <ConfirmDialog
        open={weg !== null}
        title={`„${weg?.filename}“ entfernen?`}
        confirmLabel="Entfernen"
        danger
        onConfirm={() => {
          if (weg)
            void action.run(async () => {
              await entfernen({ data: { id: weg.id } });
              await neuLaden();
            });
        }}
        onClose={() => setWeg(null)}
      >
        <p>Neue E-Mails bekommen die Datei nicht mehr. Bei schon gesendeten bleibt sie.</p>
      </ConfirmDialog>
    </fieldset>
  );
}

/** Betreff und Text mit Name und Anrede des Kunden; der Beleg darin ist ein Beispiel */
function Vorschau({
  vorlage: { kind, language },
  text,
  kunden,
  onClose,
}: {
  vorlage: Vorlage;
  text: { subject: string; body: string };
  kunden: Daten["kunden"];
  onClose: () => void;
}) {
  const laden = useServerFn(getMailVorschau);
  const [contactId, setContactId] = useState("");
  const [ergebnis, setErgebnis] = useState<{ subject: string; body: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const { subject, body } = text;
  useEffect(() => {
    // let: Eine ältere Antwort darf die zum zuletzt gewählten Kunden nicht ersetzen
    let aktuell = true;
    laden({ data: { kind, language, subject, body, contactId: contactId || null } })
      .then((neu) => {
        if (!aktuell) return;
        setErgebnis(neu);
        setFehler(null);
      })
      .catch((error: unknown) => aktuell && setFehler(errorMessage(error)));
    return () => {
      aktuell = false;
    };
  }, [laden, kind, language, subject, body, contactId]);
  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(event) => event.preventDefault()} noValidate>
      <Field label="Kunde" hint="Name und Anrede kommen von ihm, Nummer, Beträge und Daten sind Beispiele">
        {(control) => <ContactCombobox {...control} rolle="kunde" contacts={kunden} contactId={contactId} placeholder="Muster GmbH" onChoose={setContactId} />}
      </Field>
      {fehler && (
        <div className="banner banner-danger" role="alert">
          {fehler}
        </div>
      )}
      {ergebnis && (
        <div className="stack" aria-live="polite" style={{ gap: 12, overflowWrap: "anywhere" }}>
          <p style={{ margin: 0 }}>
            <strong>{ergebnis.subject}</strong>
          </p>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{ergebnis.body}</p>
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>
    </form>
  );
}
