import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { saveRechtstext, uploadRechtstext } from "../../server/functions/kundenportal.ts";
import { Field } from "../Field.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { UploadButton } from "../UploadButton.tsx";
import type { PortalDaten } from "./PortalEinstellungenCard.tsx";

/** AGB oder Widerrufsbelehrung als Text oder PDF. Jede Änderung wird eine neue Fassung, ältere Annahmen behalten ihre */
export function RechtstextCard({
  kind,
  titel,
  stand,
  children,
  vorlagen,
}: {
  kind: "agb" | "widerruf";
  titel: string;
  stand: PortalDaten["agb"];
  children: ReactNode;
  /** Knöpfe, die einen Text einsetzen */
  vorlagen?: (einsetzen: (text: string) => void) => ReactNode;
}) {
  const router = useRouter();
  const save = useServerFn(saveRechtstext);
  const upload = useServerFn(uploadRechtstext);
  const { busy, notice, run } = useAction();
  const [text, setText] = useState(stand?.body ?? "");
  const geaendert = text.trim() !== (stand?.body ?? "");

  const speichern = (body: string, meldung: string) =>
    run(async () => {
      await save({ data: { kind, body } });
      setText(body);
      await router.invalidate();
    }, meldung);

  const hochladen = ([datei]: File[]) =>
    run(async () => {
      const form = new FormData();
      form.set("kind", kind);
      form.set("datei", datei!);
      await upload({ data: form });
      setText("");
      await router.invalidate();
    }, `${titel} hochgeladen.`);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void speichern(text, text.trim() ? `${titel} gespeichert.` : `${titel} entfernt.`);
  };

  return (
    <form noValidate className="card" onSubmit={onSubmit} aria-labelledby={`rechtstext-${kind}`}>
      <h2 id={`rechtstext-${kind}`}>{titel}</h2>
      {children}
      {stand && (
        <p className="small" style={{ margin: 0 }}>
          Fassung {stand.version} vom {formatDate(stand.createdAt)}
          {stand.filename && `, ${stand.filename}`} · <NewTabLink href={`/api/rechtstext/${stand.id}`}>PDF ansehen</NewTabLink>
        </p>
      )}
      <Field label="Text" hint={stand?.filename ? "Ein Text hier ersetzt die hochgeladene Datei." : "Leere Zeilen trennen Absätze."}>
        {(control) => <textarea {...control} rows={kind === "widerruf" ? 14 : 8} value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <div className="actions">
        <button type="submit" className="btn" disabled={busy || !geaendert}>
          Text speichern
        </button>
        <UploadButton accept="application/pdf" inputLabel={`${titel} als PDF`} disabled={busy} onFiles={hochladen}>
          PDF hochladen
        </UploadButton>
        {vorlagen?.(setText)}
        {stand && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void speichern("", `${titel} entfernt.`)}>
            Entfernen
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
