import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { entferneKommentar, holeKommentare, sendeKommentar, speichereKommentar } from "../../server/functions/kontaktpflege.ts";
import type { Kommentar } from "../../server/modules/kontaktpflege/index.ts";
import { useIstInhaber } from "../rechte/use-recht.tsx";
import { type Bezug, type KommentarArt, MAX_KOMMENTAR } from "./arten.ts";

interface KommentareProps {
  bezug: Bezug<KommentarArt>;
  kommentare: readonly Kommentar[];
  zugaenge: { personen: readonly { id: string; name: string }[]; ich: string };
  /** Holt den neuen Stand der Liste */
  onGeaendert: () => Promise<unknown>;
  /** Im Dialog steht neben „Kommentieren“ der Knopf zum Schließen */
  onClose?: () => void;
  /** Auf der Karte erscheint das Feld erst auf Wunsch; `onFertig` nimmt es wieder weg */
  feld?: { offen: boolean; onFertig: () => void };
}

/** Interne Kommentare zu einem Beleg, einer Unterlage oder einer Aufgabe, der älteste zuerst, darunter das Feld für den nächsten */
export function Kommentare({ bezug, kommentare, zugaenge, onGeaendert, onClose, feld }: KommentareProps) {
  const { busy, notice, setNotice, run } = useAction();
  const sende = useServerFn(sendeKommentar);
  const entferne = useServerFn(entferneKommentar);
  const [text, setText] = useState("");
  const [aendern, setAendern] = useState<string | null>(null);
  const [loeschen, setLoeschen] = useState<Kommentar | null>(null);

  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await sende({ data: { bezug, text } });
      setText("");
      await onGeaendert();
      feld?.onFertig();
    });
  }
  function entfernen({ id }: Kommentar) {
    void run(async () => {
      await entferne({ data: { id } });
      await onGeaendert();
    }).then((ok) => ok && setNotice({ tone: "ok", text: "Kommentar gelöscht.", fokus: true }));
  }

  return (
    <div className="stack">
      {kommentare.length > 0 && (
        <ul className="kommentare">
          {kommentare.map((kommentar) => (
            <li key={kommentar.id}>
              <p className="small muted">
                <strong>{kommentar.name ?? "Früherer Zugang"}</strong> · {formatDateTime(kommentar.erstelltAt)}
                {kommentar.geaendertAt && " · geändert"}
              </p>
              {aendern === kommentar.id ? (
                <KommentarAendern kommentar={kommentar} onFertig={() => setAendern(null)} onGeaendert={onGeaendert} />
              ) : (
                <>
                  <p className="kommentar-text">{kommentar.text}</p>
                  <KommentarKnoepfe
                    kommentar={kommentar}
                    eigener={kommentar.von === zugaenge.ich}
                    busy={busy}
                    onAendern={() => setAendern(kommentar.id)}
                    onLoeschen={() => setLoeschen(kommentar)}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <NoticeBanner notice={notice} />
      {(feld?.offen ?? true) && (
        <form noValidate method="post" className="stack" onSubmit={nachPruefung(absenden)}>
          <Field label="Neuer Kommentar" hint={`Nur für dich und dein Team.${zugaenge.personen.length > 1 ? " Mit @Name gibst du jemandem Bescheid." : ""}`}>
            {(control) => (
              <textarea
                {...control}
                name="text"
                required
                rows={2}
                autoFocus={feld !== undefined}
                maxLength={MAX_KOMMENTAR}
                value={text}
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </Field>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose ?? feld?.onFertig}>
              {onClose ? "Schließen" : "Abbrechen"}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Kommentieren
            </button>
          </div>
        </form>
      )}
      <ConfirmDialog
        open={loeschen !== null}
        title="Kommentar löschen?"
        confirmLabel="Löschen"
        danger
        onConfirm={() => loeschen && entfernen(loeschen)}
        onClose={() => setLoeschen(null)}
      >
        <p>Er verschwindet hier und aus der Zeitleiste. Sein letzter Stand bleibt im Änderungsprotokoll.</p>
      </ConfirmDialog>
    </div>
  );
}

interface KnoepfeProps {
  kommentar: Kommentar;
  eigener: boolean;
  busy: boolean;
  onAendern: () => void;
  onLoeschen: () => void;
}

/** Ändern kann nur, wer ihn geschrieben hat; fremde löscht der Inhaber */
function KommentarKnoepfe({ kommentar, eigener, busy, onAendern, onLoeschen }: KnoepfeProps) {
  const inhaber = useIstInhaber();
  const welcher = `Kommentar vom ${formatDateTime(kommentar.erstelltAt)}`;
  if (!eigener && !inhaber) return null;
  return (
    <div className="actions">
      {eigener && (
        <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onAendern} aria-label={`${welcher} ändern`}>
          Ändern
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost btn-danger" disabled={busy} onClick={onLoeschen} aria-label={`${welcher} löschen`}>
        Löschen
      </button>
    </div>
  );
}

function KommentarAendern({ kommentar, onFertig, onGeaendert }: { kommentar: Kommentar; onFertig: () => void; onGeaendert: () => Promise<unknown> }) {
  const { busy, notice, run } = useAction();
  const speichere = useServerFn(speichereKommentar);
  const [text, setText] = useState(kommentar.text);
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await speichere({ data: { id: kommentar.id, text } });
      await onGeaendert();
    }).then((ok) => ok && onFertig());
  }
  return (
    <form noValidate className="stack" onSubmit={nachPruefung(absenden)}>
      <NoticeBanner notice={notice} />
      <Field label="Kommentar ändern" hideLabel>
        {(control) => (
          <textarea
            {...control}
            name="text"
            required
            rows={3}
            maxLength={MAX_KOMMENTAR}
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      <div className="actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onFertig}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

interface KommentarDialogProps {
  bezug: Bezug<KommentarArt>;
  titel: string;
  onClose: () => void;
  /** Holt den neuen Stand der Seite dahinter */
  onGeaendert: () => Promise<unknown>;
}

/** Dieselben Kommentare im Dialog, für einen Eintrag der Zeitleiste und eine Aufgabe */
export function KommentarDialog({ bezug, titel, onClose, onGeaendert }: KommentarDialogProps) {
  const hole = useServerFn(holeKommentare);
  const { notice, setNotice } = useAction();
  const [stand, setStand] = useState<Awaited<ReturnType<typeof holeKommentare>> | null>(null);
  const { art, id } = bezug;
  const lade = useCallback(async () => setStand(await hole({ data: { art, id } })), [hole, art, id]);
  useEffect(() => {
    lade().catch(() => setNotice({ tone: "danger", text: "Die Kommentare ließen sich nicht laden. Versuch es noch einmal." }));
  }, [lade, setNotice]);
  return (
    <FormDialog open title={`Kommentare: ${titel}`} onClose={onClose}>
      <div className="form-dialog-message kommentar-dialog">
        <NoticeBanner notice={notice} />
        {stand ? (
          <Kommentare bezug={bezug} {...stand} onGeaendert={async () => void (await Promise.all([lade(), onGeaendert()]))} onClose={onClose} />
        ) : (
          notice === null && <p className="muted">Kommentare laden …</p>
        )}
      </div>
    </FormDialog>
  );
}
