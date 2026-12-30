import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type DragEvent, type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { TrimmedList } from "../../components/TrimmedList.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { formatDate, formatDateTime, formatSize } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import {
  deleteExchangeFileFn,
  type getExchangeFiles,
  moveToDocumentsFn,
  saveExchangeFileFn,
  uploadExchangeFilesFn,
} from "../../server/functions/austausch-dateien.ts";
import { DATEIENDUNGEN, NOTIZ_MAX, ORDNER_MAX, SEITEN_NAME, type Seite, zeigtBrowser } from "./begriffe.ts";
import { nachOrdnern } from "./ordner.ts";

type Stand = Awaited<ReturnType<typeof getExchangeFiles>>;
type Datei = Stand["dateien"][number];

const ENDUNGEN = DATEIENDUNGEN.map((endung) => `.${endung}`).join(",");

/** Dateien, die kein Beleg sind, für beide Seiten: ablegen, öffnen, einordnen, löschen, zu den Belegen verschieben */
export function DateienCard({ stand: { dateien, belege }, seite }: { stand: Stand; seite: Seite }) {
  const { busy, notice, setNotice, run } = useAction();
  const [auswahl, setAuswahl] = useState<File[] | null>(null);
  const [aendert, setAendert] = useState<Datei | null>(null);
  const [loescht, setLoescht] = useState<Datei | null>(null);
  const [zieht, setZieht] = useState(false);
  const router = useRouter();
  const navigate = useNavigate();
  const entfernen = useServerFn(deleteExchangeFileFn);
  const verschieben = useServerFn(moveToDocumentsFn);
  const ordner = [...new Set(dateien.map((datei) => datei.ordner).filter(Boolean))];

  function waehle(files: File[]) {
    setNotice(null);
    if (files.length > 0) setAuswahl(files);
  }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    setZieht(false);
    waehle([...event.dataTransfer.files]);
  }

  const zeile = (datei: Datei) => (
    <Zeile
      key={datei.id}
      datei={datei}
      seite={seite}
      busy={busy}
      onAendern={() => setAendert(datei)}
      onLoeschen={() => setLoescht(datei)}
      onVerschieben={
        belege
          ? () =>
              void run(async () => {
                const { id } = await verschieben({ data: datei.id });
                await navigate({ to: "/belege/$id", params: { id } });
              })
          : undefined
      }
    />
  );

  return (
    <section
      className={`card austausch-dateien${zieht ? " dragging" : ""}`}
      aria-labelledby="dateien-heading"
      onDragOver={(event) => {
        event.preventDefault();
        setZieht(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setZieht(false);
      }}
      onDrop={onDrop}
    >
      <div className="rueckfrage-kopf">
        <h2 id="dateien-heading" style={{ margin: 0 }}>
          Dateien
        </h2>
        <UploadButton className="btn" multiple accept={ENDUNGEN} inputLabel="Dateien auswählen" aria-describedby="dateien-hinweis" onFiles={waehle}>
          Dateien hochladen
        </UploadButton>
      </div>
      <p id="dateien-hinweis" className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Für alles, was kein Beleg ist, etwa Lohnabrechnungen, Verträge oder Bescheide. Bis 100 MB je Datei
        <span className="pointer-fine">, auch hierher gezogen</span>.
      </p>
      <NoticeBanner notice={notice} />
      {nachOrdnern(dateien).map((gruppe) => (
        <div key={gruppe.ordner}>
          {gruppe.ordner && <h3 className="austausch-ordner">{gruppe.ordner}</h3>}
          <TrimmedList items={gruppe.dateien} renderItem={zeile} noun="Dateien" title={gruppe.ordner || "Dateien"} notice={notice} />
        </div>
      ))}
      <AngabenDialog
        key={auswahl ? "neu" : (aendert?.id ?? "zu")}
        dateien={auswahl}
        datei={aendert}
        ordner={ordner}
        an={seite === "firma" ? "Deine Steuerberatung sieht" : "Dein Mandant sieht"}
        onClose={() => {
          setAuswahl(null);
          setAendert(null);
        }}
        onFertig={setNotice}
      />
      <ConfirmDialog
        open={loescht !== null}
        title={`„${loescht?.filename ?? ""}“ löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() => {
          const { id, filename } = loescht!;
          void run(async () => {
            await entfernen({ data: id });
            await router.invalidate();
            setNotice({ tone: "ok", text: `„${filename}“ gelöscht.`, fokus: true });
          });
        }}
        onClose={() => setLoescht(null)}
      >
        <p>Die Datei ist danach für beide Seiten weg. Lade sie vorher herunter, wenn du sie noch brauchst oder aufbewahren musst (§ 147 AO).</p>
      </ConfirmDialog>
    </section>
  );
}

/** Eine Datei: Name als Link, darunter Größe, von wem und wann, und ob die andere Seite sie schon geöffnet hat */
function Zeile({
  datei,
  seite,
  busy,
  onAendern,
  onLoeschen,
  onVerschieben,
}: {
  datei: Datei;
  seite: Seite;
  busy: boolean;
  onAendern: () => void;
  onLoeschen: () => void;
  onVerschieben: (() => void) | undefined;
}) {
  const adresse = `/api/austausch/${datei.id}`;
  const fremd = datei.seite !== seite;
  const darfAendern = seite === "firma" || !fremd;
  const punkte: ActionMenuItem[] = [{ key: "laden", label: "Herunterladen", href: `${adresse}?download` }];
  if (darfAendern) punkte.push({ key: "aendern", label: "Ordner und Notiz ändern", disabled: busy, onSelect: onAendern });
  if (onVerschieben) punkte.push({ key: "beleg", label: "Zu den Belegen verschieben", disabled: busy, onSelect: onVerschieben });
  if (darfAendern) punkte.push({ key: "loeschen", label: "Löschen", danger: true, trenner: true, disabled: busy, onSelect: onLoeschen });
  return (
    <div className="history-row">
      <div className="austausch-datei">
        <span>
          {zeigtBrowser(datei.filename) ? (
            <NewTabLink href={adresse}>{datei.filename}</NewTabLink>
          ) : (
            <a href={`${adresse}?download`} download>
              {datei.filename}
            </a>
          )}{" "}
          {fremd && !datei.geoeffnetAt && (
            <Status tone="info" inline>
              Neu
            </Status>
          )}
        </span>
        <span className="small muted">
          {formatSize(datei.size)} · {datei.name} ({SEITEN_NAME[datei.seite]}) · {formatDateTime(datei.hochgeladenAt)}
          {!fremd && ` · ${datei.geoeffnetAt ? `geöffnet am ${formatDate(datei.geoeffnetAt)}` : "noch nicht geöffnet"}`}
        </span>
        {datei.notiz && <span className="small">{datei.notiz}</span>}
      </div>
      <MoreActionsMenu label={`Aktionen für ${datei.filename}`} ghost items={punkte} />
    </div>
  );
}

/** Ordner und Notiz: für neue Dateien vor dem Hochladen, sonst zum Ändern */
function AngabenDialog({
  dateien,
  datei,
  ordner: vorhandene,
  an,
  onClose,
  onFertig,
}: {
  dateien: File[] | null;
  datei: Datei | null;
  ordner: string[];
  /** „Deine Steuerberatung sieht“ */
  an: string;
  onClose: () => void;
  onFertig: (notice: Notice) => void;
}) {
  const router = useRouter();
  const hochladen = useServerFn(uploadExchangeFilesFn);
  const speichern = useServerFn(saveExchangeFileFn);
  const { busy, notice, run } = useAction();
  const [ordner, setOrdner] = useState(datei?.ordner ?? "");
  const [notiz, setNotiz] = useState(datei?.notiz ?? "");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (datei) {
        await speichern({ data: { id: datei.id, angaben: { ordner, notiz } } });
        await router.invalidate();
      } else {
        const form = new FormData();
        for (const file of dateien ?? []) form.append("files", file);
        form.append("ordner", ordner);
        form.append("notiz", notiz);
        const ergebnisse = await hochladen({ data: form });
        await router.invalidate();
        onFertig(ergebnisText(ergebnisse));
      }
      onClose();
    });
  }

  return (
    <FormDialog open={dateien !== null || datei !== null} title={datei ? "Ordner und Notiz" : "Dateien hochladen"} gesperrt={busy} onClose={onClose}>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <p className="small" style={{ marginBottom: 0, overflowWrap: "anywhere" }}>
          {datei ? datei.filename : dateinamen(dateien ?? [])}
        </p>
        <Field label="Ordner (optional)" hint="Zum Beispiel Lohn 2026.">
          {(control) => (
            <>
              <input
                {...control}
                list="austausch-ordner"
                autoComplete="off"
                maxLength={ORDNER_MAX}
                value={ordner}
                onChange={(e) => setOrdner(e.target.value)}
              />
              <datalist id="austausch-ordner">
                {vorhandene.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Notiz (optional)" hint={`${an} sie an der Datei.`}>
          {(control) => <textarea {...control} rows={2} maxLength={NOTIZ_MAX} value={notiz} onChange={(e) => setNotiz(e.target.value)} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {datei ? "Speichern" : busy ? "Wird hochgeladen …" : "Hochladen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const dateinamen = (dateien: File[]) =>
  dateien.length > 5 ? `${dateien.length} Dateien` : dateien.map((datei) => `${datei.name} (${formatSize(datei.size)})`).join(", ");

function ergebnisText(ergebnisse: Awaited<ReturnType<typeof uploadExchangeFilesFn>>): Notice {
  const fehler = ergebnisse.flatMap((e) => (e.fehler ? [e.fehler] : []));
  const neu = ergebnisse.filter((e) => !e.fehler && !e.schonDa).length;
  const schonDa = ergebnisse.filter((e) => e.schonDa);
  const saetze = [
    neu > 0 ? `${neu === 1 ? "Eine Datei" : `${neu} Dateien`} hochgeladen.` : "",
    ...schonDa.map((e) => `${e.filename} lag schon hier.`),
    ...fehler,
  ].filter(Boolean);
  return { tone: fehler.length > 0 ? "danger" : "ok", text: saetze.join(" "), fokus: true };
}
