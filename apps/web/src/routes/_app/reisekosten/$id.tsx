import { formatEuro, REISEPOSTEN, REISEPOSTEN_KEYS } from "@haben/core";
import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, Fragment, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { formatDate } from "../../../lib/format.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { Abrechnung, gesamtbetrag, type Reise } from "../../../openbuch/reisen/ReiseAnsicht.tsx";
import { ReiseAuszahlung } from "../../../openbuch/reisen/ReiseAuszahlung.tsx";
import { ReiseForm } from "../../../openbuch/reisen/ReiseForm.tsx";
import { ReiseStatus, reisezeit } from "../../../openbuch/reisen/ReiseStatus.tsx";
import { getReise, getReiseFormular, reiseStornierenFn } from "../../../server/functions/reisen.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/reisekosten.css?url";

/** Eine Reise: als Entwurf das Formular, gebucht die Abrechnung mit Auszahlung, PDF, Storno und Korrektur */
export const Route = createFileRoute("/_app/reisekosten/$id")({
  loader: async ({ params }) => {
    const reise = await getReise({ data: { id: params.id } });
    if (!reise) throw notFound();
    const bearbeiten = reise.stand === "entwurf" && reise.bearbeitbar;
    return { reise, formular: bearbeiten ? await getReiseFormular({ data: { id: params.id } }) : null };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Reise ${loaderData.reise.reise.ziel || loaderData.reise.reise.name}` : "Reise") }],
    links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })),
  }),
  component: ReisePage,
});

function StornoDialog({ d, korrektur, onClose }: { d: Reise; korrektur: boolean; onClose: () => void }) {
  const router = useRouter();
  const navigate = useNavigate();
  const stornieren = useServerFn(reiseStornierenFn);
  const { busy, notice, run } = useAction();
  const [grund, setGrund] = useState("");
  const { form, error, check } = useSubmitCheck({ grund: grund.trim().length < 3 ? "Nenne den Grund." : null });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const { id } = await stornieren({ data: { id: d.reise.id, grund: grund.trim(), korrektur, amHeutigenTag: d.gesperrt !== null } });
      await router.invalidate();
      onClose();
      if (id) await navigate({ to: "/reisekosten/$id", params: { id } });
    });
  };
  return (
    <FormDialog open title={korrektur ? `${d.reise.nummer} korrigieren?` : `${d.reise.nummer} stornieren?`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p className="small muted" style={{ margin: 0 }}>
          OpenBuch bucht {formatEuro(gesamtbetrag(d))} zurück, die Abrechnung bleibt sichtbar. Ausgelegte Belege sind danach wieder offen.
          {korrektur && " Dieselben Angaben stehen dann als neuer Entwurf da, den du änderst und buchst."}
        </p>
        {d.gesperrt && (
          <p className="banner" role="note" style={{ margin: 0 }}>
            {d.gesperrt} Die Gegenbuchung{korrektur ? " und die korrigierte Reise stehen" : " steht"} deshalb am heutigen Tag, {formatDate(d.today)}.
          </p>
        )}
        <Field label="Grund" error={error("grund")}>
          {(control) => <input {...control} value={grund} maxLength={500} onChange={(e) => setGrund(e.target.value)} required />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className={korrektur ? "btn btn-primary" : "btn btn-destructive"} disabled={busy}>
            {korrektur ? "Korrigieren" : "Stornieren"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function Aktionen({ d }: { d: Reise }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"storno" | "korrektur" | null>(null);
  const { id } = d.reise;
  const aenderbar = d.stand === "gebucht" && d.bearbeitbar;
  return (
    <div className="actions">
      <NewTabLink href={`/api/reisekosten/${id}`} className="btn">
        Abrechnung als PDF
      </NewTabLink>
      {d.bearbeitbar && (
        <MoreActionsMenu
          label="Weitere Aktionen"
          items={[
            { key: "kopieren", label: "Reise kopieren", icon: "duplicate", onSelect: () => void navigate({ to: "/reisekosten/neu", search: { kopie: id } }) },
            ...(aenderbar
              ? [
                  { key: "korrigieren", label: "Korrigieren", icon: "pencil" as const, onSelect: () => setDialog("korrektur") },
                  { key: "stornieren", label: "Stornieren", danger: true, onSelect: () => setDialog("storno") },
                ]
              : []),
          ]}
        />
      )}
      {dialog && <StornoDialog d={d} korrektur={dialog === "korrektur"} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Verweise({ d }: { d: Reise }) {
  const link = (r: { id: string; nummer: string | null }, text: string) => (
    <Link to="/reisekosten/$id" params={{ id: r.id }}>
      {r.nummer ?? text}
    </Link>
  );
  if (d.storno)
    return (
      <p className="banner" role="note">
        Storniert am {formatDate(new Date(d.storno.am).toISOString().slice(0, 10))}: {d.storno.grund}
        {d.ersetztDurch && <> Ersetzt durch {link(d.ersetztDurch, "einen Entwurf")}.</>}
      </p>
    );
  return (
    d.ersetzt && (
      <p className="small muted" style={{ margin: 0 }}>
        Ersetzt die stornierte Reise {link(d.ersetzt, "")}.
      </p>
    )
  );
}

function Angaben({ d }: { d: Reise }) {
  const { reise: r } = d;
  const { summen } = r.abrechnung;
  const betraege = [...REISEPOSTEN_KEYS.map((p) => [REISEPOSTEN[p], summen[p]] as const), ["Ausgelegte Belege", gesamtbetrag(d) - r.gesamt] as const].filter(
    ([, betrag]) => betrag !== 0,
  );
  return (
    <section className="card stack" aria-label="Angaben">
      <dl className="facts facts-lang">
        <dt>Gereist</dt>
        <dd>{r.name}</dd>
        <dt>Zeit</dt>
        <dd>
          {reisezeit(r)}, {r.angaben.beginnZeit} bis {r.angaben.endeZeit} Uhr
        </dd>
        <dt>Anlass</dt>
        <dd>{r.anlass}</dd>
        {betraege.map(([name, betrag]) => (
          <Fragment key={name}>
            <dt>{name}</dt>
            <dd className="amount">{formatEuro(betrag)}</dd>
          </Fragment>
        ))}
        <dt>Summe</dt>
        <dd className="amount">
          <strong>{formatEuro(gesamtbetrag(d))}</strong>
        </dd>
      </dl>
      {r.notiz && (
        <p className="small muted" style={{ margin: 0 }}>
          {r.notiz}
        </p>
      )}
    </section>
  );
}

function ReisePage() {
  const { reise: d, formular } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/reisekosten">Reisekosten</Link>
          </div>
          <div className="title-with-status">
            <h1>
              {d.reise.ziel || "Reise ohne Ziel"}
              {d.reise.nummer && ` · ${d.reise.nummer}`}
            </h1>
            <ReiseStatus stand={d.stand} offen={d.offen > 0 ? d.offen : null} />
          </div>
        </div>
        <Aktionen d={d} />
      </div>
      <Verweise d={d} />
      {formular ? (
        <ReiseForm key={d.reise.id} data={formular} />
      ) : (
        <div className="stack" style={{ gap: 24 }}>
          <Angaben d={d} />
          <ReiseAuszahlung d={d} />
          <Abrechnung d={d} />
        </div>
      )}
    </>
  );
}
