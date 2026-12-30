import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { type TagChoice, TagCombobox } from "../../components/TagCombobox.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { deleteContactNoteFn, saveContactNote } from "../../server/functions/contact-notes.ts";
import { entferneKommentar, speichereEintragTags, speichereKommentar } from "../../server/functions/kontaktpflege.ts";
import type { VerlaufEintrag } from "../../server/modules/kontaktpflege/index.ts";
import { AufgabeDialog } from "../aufgaben/AufgabeDialog.tsx";
import { BELEG_ARTEN, type Bezug, MAX_KOMMENTAR } from "./arten.ts";
import { KommentarDialog } from "./Kommentare.tsx";
import type { EintragAktion } from "./VerlaufZeile.tsx";

/** Höchstens so viele Zeichen je Notiz, wie der Server annimmt (MAX_NOTE_LENGTH in contact-notes.ts) */
export const MAX_NOTIZ = 10_000;

interface EintragDialogeProps {
  kontakt: { id: string; name: string };
  offen: { aktion: EintragAktion; eintrag: VerlaufEintrag } | null;
  tags: readonly TagChoice[];
  onClose: () => void;
  onGeaendert: () => Promise<unknown>;
  onLoeschen: (eintrag: VerlaufEintrag) => void;
}

/** Was das Menü eines Eintrags öffnet */
export function EintragDialoge({ kontakt, offen, tags, onClose, onGeaendert, onLoeschen }: EintragDialogeProps) {
  if (!offen) return null;
  const { aktion, eintrag } = offen;
  const gemeinsam = { eintrag, onClose, onGeaendert };
  switch (aktion) {
    case "kommentare":
      return eintrag.kommentierbar && <KommentarDialog bezug={eintrag.kommentierbar} titel={eintrag.titel} onClose={onClose} onGeaendert={onGeaendert} />;
    case "tags":
      return <TagsDialog {...gemeinsam} tags={tags} />;
    case "aendern":
      return <TextDialog {...gemeinsam} contactId={kontakt.id} />;
    case "aufgabe": {
      const art = BELEG_ARTEN.find((a) => a === eintrag.art);
      const beleg: Bezug | null = art ? { art, id: eintrag.id } : null;
      return (
        <AufgabeDialog
          aufgabe={null}
          vorgabe={{ kontakt, ...(beleg && { beleg: { ...beleg, titel: eintrag.titel } }) }}
          onClose={onClose}
          onGespeichert={onGeaendert}
        />
      );
    }
    case "loeschen":
      return (
        <ConfirmDialog
          open
          title={eintrag.art === "notiz" ? "Notiz löschen?" : "Kommentar löschen?"}
          confirmLabel="Löschen"
          danger
          onConfirm={() => onLoeschen(eintrag)}
          onClose={onClose}
        >
          <p>Der Text verschwindet aus der Zeitleiste. Sein letzter Stand bleibt im Änderungsprotokoll.</p>
        </ConfirmDialog>
      );
    default:
      return null;
  }
}

/** Löscht eine Notiz oder einen Kommentar der Zeitleiste */
export function useTextLoeschen() {
  const notizWeg = useServerFn(deleteContactNoteFn);
  const kommentarWeg = useServerFn(entferneKommentar);
  return ({ art, id }: VerlaufEintrag) => (art === "notiz" ? notizWeg({ data: { id } }) : kommentarWeg({ data: { id } }));
}

interface FormularProps {
  titel: string;
  onClose: () => void;
  onGeaendert: () => Promise<unknown>;
  speichern: () => Promise<unknown>;
  children: ReactNode;
}

function EintragFormular({ titel, onClose, onGeaendert, speichern, children }: FormularProps) {
  const { busy, notice, run } = useAction();
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await speichern();
      await onGeaendert();
    }).then((ok) => ok && onClose());
  }
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form noValidate className="stack" onSubmit={nachPruefung(absenden)}>
        <NoticeBanner notice={notice} />
        <fieldset className="fieldset-plain" disabled={busy}>
          {children}
        </fieldset>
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

type DialogProps = Pick<EintragDialogeProps, "onClose" | "onGeaendert"> & { eintrag: VerlaufEintrag };

function TagsDialog({ eintrag, tags, ...rest }: DialogProps & { tags: readonly TagChoice[] }) {
  const speichere = useServerFn(speichereEintragTags);
  const [namen, setNamen] = useState(() => eintrag.tags.map((tag) => tag.name));
  const { taggbar: art, id, titel } = eintrag;
  if (!art) return null;
  return (
    <EintragFormular {...rest} titel="Tags ändern" speichern={() => speichere({ data: { art, id, tags: namen } })}>
      <Field label="Tags" hint={`Zu „${titel}“. Dieselben Tags wie bei deinen Kontakten.`}>
        {(control) => <TagCombobox {...control} tags={tags} value={namen} onChange={setNamen} />}
      </Field>
    </EintragFormular>
  );
}

function TextDialog({ eintrag, contactId, ...rest }: DialogProps & { contactId: string }) {
  const notiz = eintrag.art === "notiz";
  const speichereNotiz = useServerFn(saveContactNote);
  const speichereText = useServerFn(speichereKommentar);
  const [text, setText] = useState(eintrag.text);
  const { id } = eintrag;
  return (
    <EintragFormular
      {...rest}
      titel={notiz ? "Notiz ändern" : "Kommentar ändern"}
      speichern={() => (notiz ? speichereNotiz({ data: { contactId, id, text } }) : speichereText({ data: { id, text } }))}
    >
      <Field label={notiz ? "Notiz" : "Kommentar"}>
        {(control) => (
          <textarea
            {...control}
            name="text"
            required
            rows={8}
            maxLength={notiz ? MAX_NOTIZ : MAX_KOMMENTAR}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
    </EintragFormular>
  );
}
