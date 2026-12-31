import { datumText, LOHN_ENDE } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { KartenKopf } from "../../../components/lohn/KartenKopf.tsx";
import { AlleBeenden } from "../../../components/lohnende/AlleBeenden.tsx";
import { EndeDialog } from "../../../components/lohnende/EndeDialog.tsx";
import { NeueNummer } from "../../../components/lohnende/NeueNummer.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../../components/Status.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getLohnende, loescheLohnendeFn } from "../../../server/functions/lohn-ende.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn beenden oder umziehen: Betriebsende, letzte Beschäftigung, Insolvenz, Programmwechsel (docs/lohn-ende.md) */

export const Route = createFileRoute("/_app/lohn/ende")({
  loader: () => getLohnende(),
  head: () => ({ meta: [{ title: tabTitel("Lohn beenden oder umziehen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: EndePage,
});

type Ende = Awaited<ReturnType<typeof getLohnende>>["enden"][number];

const STAND = {
  true: { text: "Erledigt", tone: "ok" },
  false: { text: "Offen", tone: "warn", emphasis: "notice" },
  null: { text: "Selbst prüfen", tone: "info" },
} as const satisfies Record<string, StatusLook>;

function EndeKarte({ ende }: { ende: Ende }) {
  const router = useRouter();
  const loeschen = useServerFn(loescheLohnendeFn);
  const { busy, notice, run } = useAction();
  const [fragen, setFragen] = useState(false);
  const { name, tag } = LOHN_ENDE[ende.art];
  const id = `ende-${ende.id}`;
  return (
    <section className="card stack" aria-labelledby={id}>
      <KartenKopf id={id} titel={name}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setFragen(true)}>
          Zurücknehmen
        </button>
      </KartenKopf>
      <p style={{ margin: 0 }}>
        {ende.art === "insolvenz" ? (ende.abgelehnt ? "Mangels Masse abgelehnt am" : "Verfahren eröffnet am") : `${tag}:`} {datumText(ende.tag)}
        {ende.notiz && <span className="muted"> · {ende.notiz}</span>}
      </p>
      {ende.freigestellt.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Freigestellt: {ende.freigestellt.map((f) => `${f.name} ab ${datumText(f.ab)}`).join(", ")}
        </p>
      )}
      {ende.art === "insolvenz" && <NeueNummer key={ende.unternehmensnummer} id={ende.id} bisher={ende.unternehmensnummer} />}
      <ul className="lohn-verlauf">
        {ende.schritte.map((s) => {
          const { text, ...look } = STAND[`${s.erledigt}`];
          return (
            <li key={s.titel}>
              <div>
                <strong>{s.link ? <Link to={s.link}>{s.titel}</Link> : s.titel}</strong>
                <p className="small">{s.text}</p>
              </div>
              <Status {...look}>{text}</Status>
            </li>
          );
        })}
      </ul>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragen}
        title={`„${name}“ zurücknehmen?`}
        confirmLabel="Zurücknehmen"
        danger
        onConfirm={() =>
          void run(async () => {
            await loeschen({ data: ende.id });
            await router.invalidate({ sync: true });
          })
        }
        onClose={() => setFragen(false)}
      >
        <p>Die Meldungen daraus verschwinden. Was du schon abgegeben hast, stornierst du im SV-Meldeportal. Eingetragene Austritte bleiben.</p>
      </ConfirmDialog>
    </section>
  );
}

function EndePage() {
  const { enden, personen } = Route.useLoaderData();
  const [offen, setOffen] = useState(false);
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Lohn beenden oder umziehen</h1>
          <p className="muted" style={{ margin: 0 }}>
            Betrieb schließen, letzte Beschäftigung, Insolvenz oder anderes Lohnprogramm: OpenBuch erstellt die Meldungen und zeigt, was noch fehlt.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setOffen(true)}>
            Ende eintragen
          </button>
        </div>
      </div>
      <div className="stack">
        {enden.map((e) => (
          <EndeKarte key={e.id} ende={e} />
        ))}
        <AlleBeenden personen={personen} />
      </div>
      {offen && <EndeDialog personen={personen} onClose={() => setOffen(false)} />}
    </>
  );
}
