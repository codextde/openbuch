import { LOHNART_BASEN, LOHNART_GRUPPEN, type LohnartBasis, type LohnartGruppe } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import type { Lohnart } from "../../../components/lohn/bezug.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { getLohnarten, saveLohnartFn } from "../../../server/functions/lohnbezuege.ts";

/* Lohnarten: die festen mit ihrer Behandlung in Steuer und Sozialversicherung, eigene dazu (docs/lohn-bezuege.md) */

export const Route = createFileRoute("/_app/lohn/lohnarten")({
  loader: () => getLohnarten(),
  head: () => ({ meta: [{ title: tabTitel("Lohnarten") }] }),
  component: LohnartenPage,
});

const BASEN = Object.keys(LOHNART_BASEN) as LohnartBasis[];

const behandlung = (a: Lohnart) => {
  if (a.key === "abfindung") return "Einmalzahlung, steuerpflichtig, beitragsfrei";
  if (a.zuschlag) return `Steuer- und beitragsfrei bis ${a.stunden?.prozent} % des Grundlohns, dieser höchstens 50 € und 25 € je Stunde`;
  return LOHNART_BASEN[a.basis].label;
};

function LohnartDialog({ art, onClose }: { art: Lohnart | null; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveLohnartFn);
  const { busy, notice, run } = useAction();
  const [name, setName] = useState(art?.name ?? "");
  const [basis, setBasis] = useState<LohnartBasis>(art?.basis ?? "laufend");
  const [stunden, setStunden] = useState(art?.stunden !== undefined);
  const inStunden = stunden && basis !== "frei";
  const [prozent, setProzent] = useState(String(art?.stunden?.prozent ?? 100));
  const [grundlage, setGrundlage] = useState(art?.grundlage ?? "");
  const [archiviert, setArchiviert] = useState(art?.archiviert ?? false);
  const zahl = /^\d{1,3}$/.test(prozent.trim()) ? Number(prozent) : 0;
  const pruefung = useSubmitCheck({
    name: name.trim() ? null : "Gib der Lohnart einen Namen.",
    prozent: inStunden && (zahl < 1 || zahl > 300) ? "Trag eine ganze Zahl von 1 bis 300 ein." : null,
    grundlage: basis === "frei" && !grundlage.trim() ? "Nenn die Vorschrift, etwa § 3 Nr. 15 EStG." : null,
  });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { id: art?.key ?? null, name, basis, stundenProzent: inStunden ? zahl : null, grundlage, archiviert } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title={art ? "Lohnart ändern" : "Eigene Lohnart"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Name" hint="So steht sie auf der Abrechnung" error={pruefung.error("name")}>
          {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />}
        </Field>
        <Field label="Behandlung">
          {(control) => (
            <select {...control} value={basis} onChange={(e) => setBasis(e.target.value as LohnartBasis)}>
              {BASEN.map((key) => (
                <option key={key} value={key}>
                  {LOHNART_BASEN[key].label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {basis === "frei" && (
          <Field
            label="Warum steuerfrei"
            hint="Ohne Vorschrift ist jeder Bezug steuer- und beitragspflichtig. Zuschläge für Nacht, Sonntag und Feiertag gibt es als feste Lohnarten"
            error={pruefung.error("grundlage")}
          >
            {(control) => <input {...control} value={grundlage} onChange={(e) => setGrundlage(e.target.value)} maxLength={200} autoComplete="off" />}
          </Field>
        )}
        {basis !== "frei" && (
          <label className="checkbox">
            <input type="checkbox" checked={stunden} onChange={(e) => setStunden(e.target.checked)} />
            Eingabe in Stunden
          </label>
        )}
        {inStunden && (
          <Field label="Anteil am Stundenlohn in Prozent" hint="100 für volle Stunden, 25 für einen Zuschlag von 25 %" error={pruefung.error("prozent")}>
            {(control) => <input {...control} value={prozent} onChange={(e) => setProzent(e.target.value)} inputMode="numeric" />}
          </Field>
        )}
        {art && (
          <label className="checkbox">
            <input type="checkbox" checked={archiviert} onChange={(e) => setArchiviert(e.target.checked)} />
            Archiviert, nicht mehr zur Auswahl
          </label>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function LohnartenPage() {
  const arten = Route.useLoaderData();
  const [offen, setOffen] = useState<{ art: Lohnart | null } | null>(null);
  const eigene = arten.filter((a) => a.eigen);
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Lohnarten</h1>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setOffen({ art: null })}>
          Eigene Lohnart anlegen
        </button>
      </div>
      <div className="stack">
        <section className="card stack" aria-labelledby="eigene-heading">
          <h2 id="eigene-heading" style={{ margin: 0 }}>
            Eigene Lohnarten
          </h2>
          {eigene.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Noch keine. Reicht dir eine feste Lohnart unten nicht, legst du eine eigene mit Namen und Behandlung an.
            </p>
          ) : (
            <ul className="lohn-verlauf">
              {eigene.map((a) => (
                <li key={a.key}>
                  <div>
                    <strong>{a.name}</strong>
                    <p className="small">
                      {behandlung(a)}
                      {a.stunden && `, ${a.stunden.prozent} % des Stundenlohns`}
                      {a.grundlage && `, ${a.grundlage}`}
                      {a.archiviert && ", archiviert"}
                    </p>
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ art: a })}>
                    Ändern<span className="visually-hidden">: {a.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {(Object.keys(LOHNART_GRUPPEN) as LohnartGruppe[]).map((gruppe) => (
          <section key={gruppe} className="card stack" aria-labelledby={`gruppe-${gruppe}`}>
            <h2 id={`gruppe-${gruppe}`} style={{ margin: 0 }}>
              {LOHNART_GRUPPEN[gruppe]}
            </h2>
            <ul className="lohn-verlauf">
              {arten
                .filter((a) => !a.eigen && a.gruppe === gruppe)
                .map((a) => (
                  <li key={a.key}>
                    <div>
                      <strong>{a.name}</strong>
                      <p className="small">
                        {behandlung(a)}
                        {a.hilfe && `. ${a.hilfe}`}
                      </p>
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
      {offen && <LohnartDialog key={offen.art?.key ?? "neu"} art={offen.art} onClose={() => setOffen(null)} />}
    </>
  );
}
