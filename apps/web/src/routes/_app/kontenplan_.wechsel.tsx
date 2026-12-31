import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { Bestaende } from "../../openbuch/kontenrahmen/Bestaende.tsx";
import { getKontenrahmenVorschau, saveKontenrahmenWechsel } from "../../server/functions/kontenplan.ts";
import styles from "../../styles/auswertungen.css?url";
import eigene from "../../styles/kontenplan.css?url";

/* Kontenrahmen wechseln: vorher sehen, welche Nummern sich ändern, und die eigenen Konten im neuen Rahmen benennen */

export const Route = createFileRoute("/_app/kontenplan_/wechsel")({
  loader: () => getKontenrahmenVorschau(),
  head: () => ({
    meta: [{ title: tabTitel("Kontenrahmen wechseln") }],
    links: [styles, eigene].map((href) => ({ rel: "stylesheet", href })),
  }),
  component: WechselPage,
});

type Vorschau = Awaited<ReturnType<typeof getKontenrahmenVorschau>>;

function WechselPage() {
  const vorschau = Route.useLoaderData();
  const { von, nach, sperre, ab } = vorschau;
  const router = useRouter();
  const wechseln = useServerFn(saveKontenrahmenWechsel);
  const { busy, notice, run } = useAction();
  const [nummern, setNummern] = useState<Record<string, string>>({});
  const [bestaende, setBestaende] = useState<Record<string, string>>({});
  const [fragt, setFragt] = useState(false);
  const ohneGegenstueck = vorschau.bilanz ? [] : vorschau.konten.filter((k) => k.bestand);
  const ausfuehren = () =>
    void run(async () => {
      await wechseln({ data: { von, nummern, bestaende } });
      setNummern({});
      setBestaende({});
      await router.invalidate();
    }, `Gebucht wird ab jetzt im ${nach}.`);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/konten", true)}</div>
          <h1>
            Von {von} zu {nach}
          </h1>
        </div>
        <div className="actions">
          <Link to="/kontenplan" className="btn">
            Kontenplan
          </Link>
          <button type="button" className="btn primary" disabled={busy || sperre !== null} onClick={() => setFragt(true)}>
            Auf {nach} wechseln
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {sperre && (
        <div className="banner banner-info" role="status">
          Jetzt geht der Wechsel nicht. {sperre}
        </div>
      )}
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Ab dem {formatDate(ab)} bucht OpenBuch dann im {nach}. Frühere Jahre bleiben unverändert im {von}; unter Konten zeigst du sie auf Wunsch in den neuen
        Nummern. Bestände wie Bank, Forderungen und Darlehen stehen im neuen Jahr von selbst auf dem neuen Konto.
      </p>
      <EigeneKonten vorschau={vorschau} nummern={nummern} setNummern={setNummern} />
      <Bestaende vorschau={vorschau} bestaende={bestaende} setBestaende={setBestaende} />
      {ohneGegenstueck.length > 0 && (
        <section className="card stack" aria-label="Bestände ohne neues Konto">
          <h2 style={{ margin: 0 }}>Bestände ohne neues Konto</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Für {ohneGegenstueck.map((k) => `${k.account} ${k.name}`).join(", ")} gibt es im {nach} kein eindeutiges Konto. Ihr Bestand bleibt in den alten
            Jahren stehen; gleiche das Konto am besten vorher aus.
          </p>
        </section>
      )}
      <Nummern vorschau={vorschau} />
      <ConfirmDialog
        open={fragt}
        title={`Auf ${nach} wechseln?`}
        facts={[
          { label: "Gilt ab", value: formatDate(ab), strong: true },
          { label: "Eigene Konten", value: String(vorschau.eigene.length) },
          ...(vorschau.bestaende.length > 0 ? [{ label: "Bestände", value: String(vorschau.bestaende.length) }] : []),
        ]}
        confirmLabel="Wechseln"
        onConfirm={ausfuehren}
        onClose={() => setFragt(false)}
      >
        <p>Zurück geht es nur, solange im neuen Jahr noch nichts gebucht ist. Sag deiner Steuerberatung Bescheid, wenn sie mit den Daten arbeitet.</p>
      </ConfirmDialog>
    </>
  );
}

function EigeneKonten({
  vorschau: { eigene: konten, von, nach },
  nummern,
  setNummern,
}: {
  vorschau: Vorschau;
  nummern: Record<string, string>;
  setNummern: (nummern: Record<string, string>) => void;
}) {
  if (konten.length === 0) return null;
  return (
    <section className="card stack" aria-label="Eigene Konten">
      <h2 style={{ margin: 0 }}>Eigene Konten</h2>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Sie bekommen im {nach} eine neue Nummer. Regeln, Dauerbelege, Darlehen und Entwürfe zeigen danach auf das neue Konto.
      </p>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">{von}</th>
            <th scope="col">Name</th>
            <th scope="col">Zählt wie</th>
            <th scope="col">{nach}</th>
          </tr>
        </thead>
        <tbody>
          {konten.map((k) => (
            <tr key={k.id}>
              <td className="mono" data-label={von}>
                {k.account}
              </td>
              <td data-label="Name">{k.name}</td>
              <td data-label="Zählt wie">{k.eltern}</td>
              <td data-label={nach}>
                {k.gegenstueck ? (
                  <span className="mono">{k.gegenstueck}</span>
                ) : (
                  <Field label={`Nummer für ${k.name} im ${nach}`} hideLabel style={{ width: 96 }}>
                    {(control) => (
                      <input
                        {...control}
                        className="mono"
                        inputMode="numeric"
                        maxLength={4}
                        value={nummern[k.id] ?? k.vorschlag ?? ""}
                        onChange={(e) => setNummern({ ...nummern, [k.id]: e.target.value.replace(/\D/g, "") })}
                      />
                    )}
                  </Field>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Nummern({ vorschau: { konten, von, nach } }: { vorschau: Vorschau }) {
  return (
    <section className="card stack" aria-label="Neue Nummern">
      <h2 style={{ margin: 0 }}>Neue Nummern</h2>
      {konten.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch ist nichts gebucht.
        </p>
      ) : (
        <table className="report-table stack-table">
          <thead>
            <tr>
              <th scope="col">{von}</th>
              <th scope="col">Bezeichnung</th>
              <th scope="col">{nach}</th>
              <th scope="col">Bezeichnung</th>
            </tr>
          </thead>
          <tbody>
            {konten.map((k) => (
              <tr key={k.account}>
                <td className="mono" data-label={von}>
                  {k.account}
                </td>
                <td data-label="Bezeichnung">{k.name}</td>
                <td className="mono" data-label={nach}>
                  {k.neu ?? <span className="muted">keines</span>}
                </td>
                <td data-label="Heißt dort">{k.neuName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
