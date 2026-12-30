import { germanDay, kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { zaehlerText } from "../../components/ListenFilter.tsx";
import type { useAction } from "../../lib/use-action.ts";
import { erledigteBelegeArchivieren, getErledigteBelege } from "../../server/functions/openbuch-ablage.ts";
import { useArchivRecht } from "./Archivieren.tsx";
import { ARCHIVARTEN, type Archivart } from "./arten.ts";

type Action = Pick<ReturnType<typeof useAction>, "busy" | "run" | "setNotice">;

/** Ende des Vorjahres: Das laufende Jahr bleibt in der Liste */
const vorjahresende = () => kalenderjahrZeitraum(kalenderjahr(germanDay()) - 1).bis;

const anzahlText = (art: Archivart, n: number) => zaehlerText(n, n, [ARCHIVARTEN[art].einzahl, ARCHIVARTEN[art].mehrzahl]);

/** „Erledigte archivieren“: viele auf einmal bis zu einem Tag, mit der Zahl vor dem Bestätigen */
function ErledigteDialog({ art, action, onClose }: { art: Archivart; action: Action; onClose: () => void }) {
  const router = useRouter();
  const archivieren = useServerFn(erledigteBelegeArchivieren);
  const zaehlen = useServerFn(getErledigteBelege);
  const [bis, setBis] = useState(vorjahresende);
  const [stand, setStand] = useState<{ bis: string; anzahl: number | null } | null>(null);
  useEffect(() => {
    if (!bis) return;
    // let: ein neuer Tag oder das Schließen verwirft die Antwort
    let aktuell = true;
    zaehlen({ data: { art, bis } }).then(
      (anzahl) => aktuell && setStand({ bis, anzahl }),
      () => aktuell && setStand({ bis, anzahl: null }),
    );
    return () => {
      aktuell = false;
    };
  }, [art, bis, zaehlen]);
  const anzahl = stand?.bis === bis ? stand.anzahl : undefined;
  return (
    <ConfirmDialog
      open
      title={`Erledigte ${ARCHIVARTEN[art].mehrzahl} archivieren?`}
      confirmLabel="Archivieren"
      gesperrt={!anzahl}
      onConfirm={() =>
        void action.run(async () => {
          const fertig = await archivieren({ data: { art, bis } });
          await router.invalidate();
          action.setNotice({ tone: "ok", text: `${anzahlText(art, fertig)} archiviert.` });
        })
      }
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>Nimmt alle {ARCHIVARTEN[art].erledigt}. Im Archiv und über die Suche findest du sie weiter.</p>
      <Field label="Belegdatum bis">{(control) => <DatumFeld {...control} value={bis} onChange={setBis} required />}</Field>
      <p className="small muted" role="status" style={{ margin: 0 }}>
        {!bis
          ? "Wähle einen Tag."
          : anzahl === undefined
            ? "Zählt …"
            : anzahl === null
              ? "Zählen ging nicht. Schließe das Fenster und versuche es noch einmal."
              : anzahl === 0
                ? "Bis dahin ist nichts zu archivieren."
                : anzahlText(art, anzahl)}
      </p>
    </ConfirmDialog>
  );
}

/** Unter der Liste: der Weg ins Archiv und zurück und „Erledigte archivieren“ */
export function ArchivZeile({ art, anzahl, archiv = false, action }: { art: Archivart; anzahl: number; archiv?: boolean | undefined; action: Action }) {
  const erlaubt = useArchivRecht();
  const [fragt, setFragt] = useState(false);
  const { pfad } = ARCHIVARTEN[art];
  if (!archiv && anzahl === 0 && !erlaubt) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {archiv ? (
        <>
          Hier stehen nur archivierte {ARCHIVARTEN[art].mehrzahl}.{" "}
          <Link to={pfad} search={{}}>
            Zurück zur Liste
          </Link>
        </>
      ) : (
        <>
          {anzahl > 0 && (
            <Link to={pfad} search={{ archiv: true }}>
              Archiv ({anzahl.toLocaleString("de-DE")})
            </Link>
          )}
          {anzahl > 0 && erlaubt && " · "}
          {erlaubt && (
            <button type="button" className="link-button" disabled={action.busy} onClick={() => setFragt(true)}>
              Erledigte archivieren
            </button>
          )}
        </>
      )}
      {fragt && <ErledigteDialog art={art} action={action} onClose={() => setFragt(false)} />}
    </p>
  );
}

/** Statt der Liste, wenn ohne Suche nichts bleibt, weil alles im Archiv ist oder dort nichts */
export function AllesArchiviert({ art, archiv = false }: { art: Archivart; archiv?: boolean | undefined }) {
  return (
    <p className="muted" style={{ margin: 0 }}>
      {archiv ? "Das Archiv ist leer." : `Alle ${ARCHIVARTEN[art].mehrzahl} sind im Archiv.`}
    </p>
  );
}

/** An einer gefundenen Zeile, die sonst im Archiv steht */
export const ArchivMarke = () => (
  <span className="small muted" style={{ display: "block" }}>
    Archiviert
  </span>
);
