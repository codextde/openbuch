import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useVertrieb } from "../../lib/use-rolle.tsx";
import { belegeArchivieren, belegeZurueckholen } from "../../server/functions/openbuch-ablage.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { ARCHIVARTEN, type Archivart } from "./arten.ts";

type Beleg = { id: string; nummer: string };
type Run = ReturnType<typeof useAction>["run"];

/** „vertrieb“ arbeitet nur an Angeboten und räumt die Listen nicht auf */
export function useArchivRecht(): boolean {
  const verkauf = useRecht("verkauf");
  return !useVertrieb() && verkauf;
}

/** Rückfrage mit freiwilligem Grund; danach lädt die Seite neu */
function ArchivierenDialog({ art, beleg, run, onClose }: { art: Archivart; beleg: Beleg; run: Run; onClose: () => void }) {
  const router = useRouter();
  const archivieren = useServerFn(belegeArchivieren);
  const [grund, setGrund] = useState("");
  return (
    <ConfirmDialog
      open
      title={`${ARCHIVARTEN[art].einzahl} ${beleg.nummer} archivieren?`}
      confirmLabel="Archivieren"
      onConfirm={() =>
        void run(async () => {
          await archivieren({ data: { art, ids: [beleg.id], grund } });
          await router.invalidate();
        })
      }
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>
        Danach fehlt der Beleg in der Liste. Im Archiv und über die Suche findest du ihn weiter und holst ihn jederzeit zurück.
        {art === "rechnung" && " Eine offene Rechnung bleibt unter „Offen“ und im Mahnwesen."}
        {art === "angebot" && " Der Kunde kann ein offenes Angebot weiter annehmen, solange du es nicht als abgelehnt markierst."}
      </p>
      <Field label="Grund (optional)">
        {(control) => <input {...control} type="text" maxLength={500} value={grund} onChange={(event) => setGrund(event.target.value)} />}
      </Field>
    </ConfirmDialog>
  );
}

/** Archivieren aus einer Liste: `punkt` für das Menü ⋯ der Zeile, `dialog` einmal auf der Seite */
export function useArchivieren(art: Archivart, run: Run) {
  const router = useRouter();
  const zurueckholen = useServerFn(belegeZurueckholen);
  const erlaubt = useArchivRecht();
  const [beleg, setBeleg] = useState<Beleg | null>(null);
  const punkt = ({ id, nummer, archiviert }: { id: string; nummer: string | null; archiviert: boolean }): ActionMenuItem[] => {
    if (!erlaubt || !nummer) return [];
    if (!archiviert) return [{ key: "archive", label: "Archivieren", icon: "archive", onSelect: () => setBeleg({ id, nummer }) }];
    const onSelect = () =>
      void run(async () => {
        await zurueckholen({ data: { art, ids: [id] } });
        await router.invalidate();
      });
    return [{ key: "restore", label: "Aus dem Archiv holen", icon: "archive", onSelect }];
  };
  return { punkt, dialog: beleg && <ArchivierenDialog art={art} beleg={beleg} run={run} onClose={() => setBeleg(null)} /> };
}

/** Zeile auf der Seite des Belegs: „Archivieren“ oder seit wann und warum er im Archiv ist */
export function ArchivAngabe({ art, beleg, archiv }: { art: Archivart; beleg: Beleg; archiv: { am: Date; grund: string | null } | null }) {
  const router = useRouter();
  const zurueckholen = useServerFn(belegeZurueckholen);
  const { busy, notice, run } = useAction();
  const erlaubt = useArchivRecht();
  const [fragt, setFragt] = useState(false);
  if (!erlaubt && !archiv) return null;
  const onZurueck = () =>
    void run(async () => {
      await zurueckholen({ data: { art, ids: [beleg.id] } });
      await router.invalidate();
    });
  return (
    <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
      {archiv && `Archiviert am ${formatDate(archiv.am)}${archiv.grund ? `: ${archiv.grund}` : ""}`}
      {archiv && erlaubt && " · "}
      {erlaubt && (
        <button type="button" className="link-button" disabled={busy} onClick={archiv ? onZurueck : () => setFragt(true)}>
          {archiv ? "Aus dem Archiv holen" : "Archivieren"}
        </button>
      )}
      {notice?.tone === "danger" && (
        <span className="error" role="alert">
          {" "}
          {notice.text}
        </span>
      )}
      {fragt && <ArchivierenDialog art={art} beleg={beleg} run={run} onClose={() => setFragt(false)} />}
    </p>
  );
}
