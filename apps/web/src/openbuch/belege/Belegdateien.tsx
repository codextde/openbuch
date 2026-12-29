import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { BELEG_DATEITYPEN } from "../../components/DocumentUpload.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { removeWeitereDatei, uploadWeitereDateien } from "../../server/functions/openbuch-beleg-dateien.ts";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

/** Weitere Dateien am Beleg: Menüpunkte zum Anhängen und Bearbeiten der Seiten und die Karte mit den Dateien */
export function useBelegdateien(data: Detail, { inhaber, dirty, zuDenSeiten }: { inhaber: boolean; dirty: boolean; zuDenSeiten: () => void }) {
  const router = useRouter();
  const anhaengen = useServerFn(uploadWeitereDateien);
  const { busy, notice, setNotice, run } = useAction();
  const eingabe = useRef<HTMLInputElement>(null);
  const { document: doc, openbuch } = data;

  function onFiles(files: File[]) {
    if (files.length === 0) return;
    if (dirty) return setNotice({ tone: "info", text: "Der Beleg hat ungespeicherte Änderungen. Speichere ihn zuerst." });
    void run(
      async () => {
        const form = new FormData();
        form.set("id", doc.id);
        for (const file of files) form.append("files", file);
        await anhaengen({ data: form });
        await router.invalidate({ sync: true });
      },
      files.length === 1 ? "Datei angehängt." : `${files.length} Dateien angehängt.`,
    );
  }

  const menue: ActionMenuItem[] = inhaber
    ? [
        { key: "anhaengen", label: "Weitere Datei anhängen", disabled: busy, onSelect: () => eingabe.current?.click() },
        ...(openbuch.seitenBearbeitbar
          ? [
              {
                key: "seiten",
                label: "Seiten bearbeiten",
                disabled: dirty,
                ...(dirty ? { hinweis: "Speichere den Beleg zuerst." } : {}),
                onSelect: zuDenSeiten,
              },
            ]
          : []),
      ]
    : [];
  return {
    menue,
    hinweise: (
      <>
        <input
          ref={eingabe}
          type="file"
          multiple
          accept={BELEG_DATEITYPEN}
          className="visually-hidden"
          aria-label="Weitere Dateien für diesen Beleg"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = "";
            onFiles(files);
          }}
        />
        <NoticeBanner notice={notice} />
      </>
    ),
    karte: <Belegdateien data={data} inhaber={inhaber} busy={busy} onFiles={onFiles} />,
  };
}

function Belegdateien({ data, inhaber, busy, onFiles }: { data: Detail; inhaber: boolean; busy: boolean; onFiles: (files: File[]) => void }) {
  const router = useRouter();
  const entfernen = useServerFn(removeWeitereDatei);
  const { busy: entfernt, notice, run } = useAction();
  const [frage, setFrage] = useState<{ id: string; filename: string } | null>(null);
  const { dateien, originale } = data.openbuch;
  if (dateien.length === 0 && originale.length === 0) return null;
  const offen = data.document.lockedAt === null;
  return (
    <section className="card" aria-labelledby="belegdateien-titel">
      <h2 id="belegdateien-titel">Dateien</h2>
      <ul className="beleg-dateien">
        <li>
          <span>
            <NewTabLink href={`/api/beleg/${data.document.id}`}>{data.document.filename}</NewTabLink>
            <span className="small muted">Datei des Belegs</span>
          </span>
        </li>
        {dateien.map((datei) => (
          <li key={datei.id}>
            <span>
              <NewTabLink href={`/api/belegdatei/${datei.id}`}>{datei.filename}</NewTabLink>
              <span className="small muted">
                {datei.nachBuchung ? "Nach dem Buchen angehängt" : "Angehängt"} am {formatDate(datei.hinzugefuegtAt)}
              </span>
            </span>
            {inhaber && offen && (
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                aria-label={`${datei.filename} entfernen`}
                title="Entfernen"
                disabled={entfernt}
                onClick={() => setFrage(datei)}
              >
                <Icon name="trash" size={18} />
              </button>
            )}
          </li>
        ))}
        {originale.map((datei) => (
          <li key={datei.id}>
            <span>
              <NewTabLink href={`/api/belegdatei/${datei.id}?art=original`}>{datei.filename}</NewTabLink>
              <span className="small muted">Original, aus dem dieser Beleg zusammengestellt ist</span>
            </span>
          </li>
        ))}
      </ul>
      <NoticeBanner notice={notice} />
      {inhaber && (
        <div className="actions">
          <UploadButton className="btn btn-sm" multiple accept={BELEG_DATEITYPEN} disabled={busy} inputLabel="Datei an den Beleg anhängen" onFiles={onFiles}>
            {busy ? "Lädt hoch …" : "Datei anhängen"}
          </UploadButton>
        </div>
      )}
      <ConfirmDialog
        open={frage !== null}
        title={`${frage?.filename ?? "Datei"} entfernen?`}
        confirmLabel="Entfernen"
        danger
        onConfirm={() => {
          if (!frage) return;
          const { id } = frage;
          void run(async () => {
            await entfernen({ data: id });
            await router.invalidate({ sync: true });
          });
        }}
        onClose={() => setFrage(null)}
      >
        <p>Die Datei wird gelöscht. Der Beleg selbst bleibt.</p>
      </ConfirmDialog>
    </section>
  );
}
