import { REGEL_VORLAGEN } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { loescheRegelFn } from "../../server/functions/bank-abgleich.ts";
import { merkmaleText, type Regel, regelAusVorlage, regelBearbeiten, regelBuchungText, type RegelDaten, type RegelEntwurf } from "./-bank-regel.ts";

/** Eigene Regeln, je eine Zeile mit Merkmalen und Buchung */
export function RegelListe({ data, onBearbeiten }: { data: RegelDaten; onBearbeiten: (entwurf: RegelEntwurf) => void }) {
  const loeschen = useServerFn(loescheRegelFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [weg, setWeg] = useState<Regel | null>(null);
  return (
    <section className="card" aria-labelledby="regeln-heading">
      <h2 id="regeln-heading" style={{ margin: 0 }}>
        Deine Regeln
      </h2>
      <NoticeBanner notice={notice} />
      {data.regeln.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine Regel. Übernimm eine der Vorlagen oder lege selbst eine an.
        </p>
      ) : (
        <ul className="regel-liste">
          {data.regeln.map((regel) => {
            const konto = data.konten.find((k) => k.id === regel.bankAccountId)?.name;
            const zusatz = !regel.aktiv ? "pausiert" : regel.automatisch ? "bucht ohne Klick" : "schlägt vor";
            return (
              <li key={regel.id} className="regel-zeile" data-pausiert={regel.aktiv ? undefined : ""}>
                <div className="regel-text">
                  <strong>{regel.name}</strong>
                  <span>
                    {regelBuchungText(regel, data.kategorien)} · {zusatz}
                  </span>
                  <span className="muted small">{merkmaleText(regel, konto)}</span>
                </div>
                <MoreActionsMenu
                  label={`Aktionen zur Regel ${regel.name}`}
                  schwebend
                  items={[
                    { key: "aendern", label: "Ändern …", icon: "pencil", disabled: busy, onSelect: () => onBearbeiten(regelBearbeiten(regel)) },
                    { key: "loeschen", label: "Löschen …", icon: "trash", disabled: busy, onSelect: () => setWeg(regel) },
                  ]}
                />
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={weg !== null}
        title={`Regel „${weg?.name ?? ""}“ löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() =>
          weg &&
          void run(async () => {
            await loeschen({ data: weg.id });
            await router.invalidate();
          }, "Regel gelöscht.")
        }
        onClose={() => setWeg(null)}
      >
        <p>Was die Regel schon gebucht hat, bleibt gebucht.</p>
      </ConfirmDialog>
    </section>
  );
}

/** Mitgelieferte Vorlagen, solange sie niemand übernommen hat */
export function RegelVorlagen({ data, onWaehlen }: { data: RegelDaten; onWaehlen: (entwurf: RegelEntwurf) => void }) {
  const offen = REGEL_VORLAGEN.filter((v) => !data.regeln.some((r) => r.vorlage === v.key));
  if (offen.length === 0) return null;
  return (
    <section className="card" aria-labelledby="vorlagen-heading">
      <h2 id="vorlagen-heading" style={{ margin: 0 }}>
        Vorlagen
      </h2>
      <p className="muted small" style={{ margin: 0 }}>
        Sie gelten erst, wenn du sie übernimmst. Vorher kannst du alles ändern.
      </p>
      <ul className="regel-liste">
        {offen.map((vorlage) => (
          <li key={vorlage.key} className="regel-zeile">
            <div className="regel-text">
              <strong>{vorlage.name}</strong>
              <span className="muted small">{vorlage.hinweis}</span>
            </div>
            <button type="button" className="btn btn-sm" aria-label={`Vorlage ${vorlage.name} übernehmen`} onClick={() => onWaehlen(regelAusVorlage(vorlage))}>
              Übernehmen …
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
