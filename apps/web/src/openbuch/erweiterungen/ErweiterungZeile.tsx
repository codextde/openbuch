import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { disconnectErweiterung, type getErweiterungen } from "../../server/functions/erweiterungen.ts";
import type { Erweiterung } from "./katalog.ts";

export type Verbindung = Awaited<ReturnType<typeof getErweiterungen>>[number];

const benutzt = ["token", "webhook"];

function Stand({ verbindung: v }: { verbindung: Verbindung }) {
  if (v.pause) return <Status tone="neutral">Angehalten</Status>;
  if (v.fehler) return <Status tone="warn">Gestört</Status>;
  const wann = v.zuletzt ? `${benutzt.includes(v.quelle) ? "zuletzt genutzt" : "zuletzt"} ${formatDateTime(v.zuletzt)}` : undefined;
  return (
    <Status tone="ok" inline detail={wann}>
      Verbunden
    </Status>
  );
}

function VerbindungZeile({
  verbindung: v,
  erweiterung,
  onGetrennt,
}: {
  verbindung: Verbindung;
  erweiterung: Erweiterung;
  onGetrennt: (stand: Verbindung[]) => void;
}) {
  const trennen = useServerFn(disconnectErweiterung);
  const { busy, notice, run } = useAction();
  const [weg, setWeg] = useState(false);
  return (
    <li>
      <div className="erweiterung-verbindung">
        <span>{[v.name, v.zweck].filter(Boolean).join(" · ")}</span>
        <Stand verbindung={v} />
        {!v.fest && (
          <button type="button" className="btn btn-sm btn-danger" disabled={busy} aria-label={`${v.name} trennen`} onClick={() => setWeg(true)}>
            {busy ? "Trenne …" : "Trennen"}
          </button>
        )}
      </div>
      {v.fehler && !v.pause && <p className="small muted">{v.fehler}</p>}
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={weg}
        title={`${v.name} trennen?`}
        confirmLabel="Trennen"
        danger
        onClose={() => setWeg(false)}
        onConfirm={() => void run(async () => onGetrennt(await trennen({ data: { quelle: v.quelle, id: v.id } })))}
      >
        <p>{erweiterung.danach}</p>
      </ConfirmDialog>
    </li>
  );
}

/** Eine Erweiterung: was sie tut, ihre Verbindungen mit Stand und der Weg zur Einrichtung */
export function ErweiterungZeile({
  erweiterung: e,
  verbindungen,
  onGetrennt,
}: {
  erweiterung: Erweiterung;
  verbindungen: Verbindung[];
  onGetrennt: (stand: Verbindung[]) => void;
}) {
  const verbunden = verbindungen.length > 0;
  return (
    <li className="erweiterung">
      <div className="erweiterung-kopf">
        <div>
          <h3>{e.name}</h3>
          <p className="small muted">{e.text}</p>
        </div>
        <Link className="btn btn-sm" {...e.ziel} aria-label={`${e.name} ${verbunden ? "verwalten" : "einrichten"}`}>
          {verbunden ? "Verwalten" : "Einrichten"}
        </Link>
      </div>
      {verbunden && (
        <ul className="erweiterung-verbindungen">
          {verbindungen.map((v) => (
            <VerbindungZeile key={`${v.quelle}-${v.id}`} verbindung={v} erweiterung={e} onGetrennt={onGetrennt} />
          ))}
        </ul>
      )}
    </li>
  );
}
