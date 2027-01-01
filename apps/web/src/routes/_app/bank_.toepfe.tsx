import { formatEuro, MAX_TOEPFE } from "@haben/core";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { BewegungDialog, UeberweisungDialog } from "../../components/toepfe/TopfAktionen.tsx";
import { TopfDialog } from "../../components/toepfe/TopfDialog.tsx";
import { TopfKarte } from "../../components/toepfe/TopfKarte.tsx";
import { eingabeAus, formularAus, LEERER_TOPF, TOPF_VORLAGEN, type TopfFormular, type TopfZeile } from "../../components/toepfe/topf-eingabe.ts";
import { freiUnbekannt } from "../../lib/freies-geld.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { deleteTopfBewegungFn, deleteTopfFn, getToepfe, getTopfUeberweisung, orderToepfeFn, saveTopfFn } from "../../server/functions/toepfe.ts";
import styles from "../../styles/toepfe.css?url";

/* Geld auf dem Geschäftskonto für Steuern und Vorhaben beiseitelegen, ohne es zu bewegen; Rechenweg in toepfe.ts (@haben/core) */

export const Route = createFileRoute("/_app/bank_/toepfe")({
  loader: () => getToepfe(),
  head: () => ({ meta: [{ title: tabTitel("Töpfe") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ToepfePage,
});

type Dialog =
  | { art: "topf"; vorgabe: TopfFormular }
  | { art: "bewegung"; topf: TopfZeile; hinein: boolean }
  | { art: "ueberweisung"; topfId: string; angaben: Awaited<ReturnType<typeof getTopfUeberweisung>> }
  | { art: "loeschen"; topf: TopfZeile };

function ToepfePage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const { busy, notice, run } = useAction();
  const speichern = useServerFn(saveTopfFn);
  const ordnen = useServerFn(orderToepfeFn);
  const loeschen = useServerFn(deleteTopfFn);
  const rueckgaengig = useServerFn(deleteTopfBewegungFn);
  const ueberweisung = useServerFn(getTopfUeberweisung);
  const neuLaden = () => router.invalidate({ sync: true });
  const danach = (arbeit: () => Promise<unknown>, meldung?: string) =>
    void run(async () => {
      await arbeit();
      await neuLaden();
    }, meldung);
  const schliessen = () => setDialog(null);

  const verschieben = (index: number, um: 1 | -1) => {
    const ids = data.toepfe.map((t) => t.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + um, 0, id!);
    danach(() => ordnen({ data: ids }));
  };
  const menu = (topf: TopfZeile, index: number): ActionMenuItem[] => [
    { key: "aendern", label: "Ändern", onSelect: () => setDialog({ art: "topf", vorgabe: formularAus(topf) }) },
    { key: "hinein", label: "Geld hineinlegen", onSelect: () => setDialog({ art: "bewegung", topf, hinein: true }) },
    { key: "heraus", label: "Geld herausnehmen", disabled: topf.stand === 0, onSelect: () => setDialog({ art: "bewegung", topf, hinein: false }) },
    {
      key: "aktiv",
      label: topf.regel.aktiv ? "Anhalten" : "Weiter füllen",
      disabled: busy,
      onSelect: () => danach(() => speichern({ data: eingabeAus({ ...formularAus(topf), aktiv: !topf.regel.aktiv }) })),
    },
    { key: "vor", label: "Nach vorn", trenner: true, disabled: busy || index === 0, onSelect: () => verschieben(index, -1) },
    { key: "zurueck", label: "Nach hinten", disabled: busy || index === data.toepfe.length - 1, onSelect: () => verschieben(index, 1) },
    { key: "loeschen", label: "Löschen", trenner: true, danger: true, disabled: busy, onSelect: () => setDialog({ art: "loeschen", topf }) },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/bank")}</div>
          <h1>Töpfe</h1>
        </div>
        <div className="actions">
          <Link className="btn" to="/bank">
            Zur Bank
          </Link>
          {data.toepfe.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={data.toepfe.length >= MAX_TOEPFE}
              onClick={() => setDialog({ art: "topf", vorgabe: LEERER_TOPF })}
            >
              <Icon name="plus" size={16} />
              Neuer Topf
            </button>
          )}
        </div>
      </div>
      <p className="muted" style={{ margin: 0, maxWidth: 760 }}>
        Leg von jeder Einnahme etwas für die Steuer oder ein Vorhaben beiseite. Das Geld bleibt auf deinem Konto, OpenBuch rechnet nur mit, was davon frei ist.
      </p>
      <NoticeBanner notice={notice} />
      {data.toepfe.length === 0 ? (
        <div className="topf-liste">
          {TOPF_VORLAGEN.map((v) => (
            <button key={v.titel} type="button" className="card topf-vorlage" onClick={() => setDialog({ art: "topf", vorgabe: v.topf })}>
              <strong>{v.titel}</strong>
              <span className="small muted">{v.text}</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <Summe {...data} />
          <div className="topf-liste">
            {data.toepfe.map((topf, index) => (
              <TopfKarte
                key={topf.id}
                topf={topf}
                daten={data}
                menu={menu(topf, index)}
                busy={busy}
                onUeberweisen={
                  topf.kontoId && topf.stand > topf.unterwegs.reduce((s, u) => s + u.betrag, 0)
                    ? () => void run(async () => setDialog({ art: "ueberweisung", topfId: topf.id, angaben: await ueberweisung({ data: topf.id }) }))
                    : null
                }
                onRueckgaengig={(id) => danach(() => rueckgaengig({ data: id }))}
              />
            ))}
          </div>
        </>
      )}
      {dialog?.art === "topf" && <TopfDialog vorgabe={dialog.vorgabe} daten={data} onClose={schliessen} onDone={neuLaden} />}
      {dialog?.art === "bewegung" && <BewegungDialog topf={dialog.topf} hinein={dialog.hinein} onClose={schliessen} onDone={neuLaden} />}
      {dialog?.art === "ueberweisung" && <UeberweisungDialog topfId={dialog.topfId} angaben={dialog.angaben} onClose={schliessen} onDone={neuLaden} />}
      {dialog?.art === "loeschen" && (
        <ConfirmDialog
          open
          danger
          title={`„${dialog.topf.name}“ löschen?`}
          confirmLabel="Topf löschen"
          onConfirm={() => danach(() => loeschen({ data: dialog.topf.id }), "Topf gelöscht.")}
          onClose={schliessen}
        >
          <p>Die {formatEuro(dialog.topf.stand)} darin zählen dann wieder als frei. Am Konto und in der Buchhaltung ändert sich nichts.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function Summe({ bestand, inToepfen, frei, ohneStand }: Pick<Awaited<ReturnType<typeof getToepfe>>, "bestand" | "inToepfen" | "frei" | "ohneStand">) {
  return (
    <dl className="card topf-summe" aria-label="Frei verfügbar">
      {bestand !== null && (
        <div>
          <dt className="small muted">Auf den Geschäftskonten</dt>
          <dd>{formatEuro(bestand)}</dd>
        </div>
      )}
      <div>
        <dt className="small muted">In Töpfen</dt>
        <dd>{formatEuro(inToepfen)}</dd>
      </div>
      <div>
        <dt className="small muted">Frei verfügbar</dt>
        {frei === null ? (
          <dd className="topf-unbekannt">
            {freiUnbekannt(ohneStand)}
            {ohneStand.length > 0 && ". Trag ihn unter Bank › ⋯ › Name und Zweck ein."}
          </dd>
        ) : (
          <dd className={frei < 0 ? "betrag-negativ" : undefined}>{formatEuro(frei)}</dd>
        )}
      </div>
    </dl>
  );
}
