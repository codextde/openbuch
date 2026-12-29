import { DUBLETTEN_GRUND } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod/mini";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { FieldGroup } from "../../../components/FieldGroup.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { fuehreZusammen, holeDubletten, holeZusammenfuehren } from "../../../server/functions/kontakte-liste.ts";
import styles from "../../../styles/openbuch-kontakte.css?url";

export const Route = createFileRoute("/_app/kontakte/zusammenfuehren")({
  validateSearch: z.object({ a: z.optional(z.uuid()), b: z.optional(z.uuid()) }),
  loaderDeps: ({ search: { a, b } }) => ({ a, b }),
  loader: async ({ deps: { a, b } }) =>
    a && b ? { paar: await holeZusammenfuehren({ data: { a, b } }), dubletten: null } : { paar: null, dubletten: await holeDubletten() },
  head: () => ({ meta: [{ title: tabTitel("Kontakte zusammenführen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ZusammenfuehrenPage,
});

type Paar = NonNullable<Awaited<ReturnType<typeof holeZusammenfuehren>>>;
type Dubletten = Awaited<ReturnType<typeof holeDubletten>>;
type Seite = "a" | "b";

const andere = (seite: Seite): Seite => (seite === "a" ? "b" : "a");
const summe = (liste: Paar["a"]["bleibt"]) => liste.reduce((n, { anzahl }) => n + anzahl, 0);
const aufzaehlung = (liste: Paar["a"]["bleibt"]) => liste.map(({ label, anzahl }) => `${anzahl} ${label}`).join(", ");

function ZusammenfuehrenPage() {
  const { paar, dubletten } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kontakte">Kontakte</Link>
          </div>
          <h1>Kontakte zusammenführen</h1>
        </div>
      </div>
      {paar ? <Vergleich key={`${paar.a.id} ${paar.b.id}`} paar={paar} /> : <Vorschlaege {...dubletten} />}
    </>
  );
}

function Vorschlaege({ paare, gesamt }: Dubletten) {
  return (
    <section className="card stack" aria-labelledby="vorschlaege">
      <h2 id="vorschlaege">Vielleicht doppelt</h2>
      {paare.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine Kontakte mit gleicher USt-IdNr., gleicher IBAN oder ähnlichem Namen am selben Ort.
        </p>
      ) : (
        <div className="table">
          {paare.map(({ a, b, gruende }) => (
            <Link key={`${a.id} ${b.id}`} to="/kontakte/zusammenfuehren" search={{ a: a.id, b: b.id }} className="table-row dubletten-zeile">
              {[a, b].map((k) => (
                <div key={k.id} style={{ minWidth: 0 }}>
                  <span className="row-title">{k.name}</span>
                  <span className="small muted ellipsis" style={{ display: "block" }}>
                    {[k.kundennummer ?? k.lieferantennummer, k.ort].filter(Boolean).join(" · ") || "–"}
                  </span>
                </div>
              ))}
              <div className="small muted">{gruende.map((grund) => DUBLETTEN_GRUND[grund]).join(", ")}</div>
            </Link>
          ))}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        {gesamt > paare.length && `${paare.length} von ${gesamt} Paaren. `}
        Zwei andere Kontakte wählst du in der <Link to="/kontakte">Kontaktliste</Link> mit „Auswählen“ und dort unter „Aktion“.
      </p>
    </section>
  );
}

function Vergleich({ paar }: { paar: Paar }) {
  const router = useRouter();
  const senden = useServerFn(fuehreZusammen);
  const { busy, notice, run } = useAction();
  const [bleibt, setBleibt] = useState<Seite>((paar.a.archiviert && !paar.b.archiviert) || summe(paar.b.bleibt) > summe(paar.a.bleibt) ? "b" : "a");
  // Nur, was jemand selbst gewählt hat; sonst gilt der bleibende Kontakt und wo er nichts hat, der andere
  const [wahl, setWahl] = useState<Partial<Record<string, Seite>>>({});
  const [frage, setFrage] = useState(false);
  const weg = andere(bleibt);
  const gilt = (zeile: Paar["unterschiede"][number]) => wahl[zeile.feld] ?? (zeile[bleibt] ? bleibt : weg);
  const ziel = paar[bleibt];
  const quelle = paar[weg];
  const zusammenfuehren = () =>
    void run(async () => {
      const vonQuelle = paar.unterschiede.filter((zeile) => gilt(zeile) === weg).map((zeile) => zeile.feld);
      const { id } = await senden({ data: { ziel: ziel.id, quelle: quelle.id, vonQuelle } });
      await router.navigate({ to: "/kontakte/$id", params: { id }, replace: true });
    });
  return (
    <>
      <NoticeBanner notice={notice} />
      <section className="card stack">
        <FieldGroup id="bleibt" label="Welcher Kontakt bleibt?">
          <div className="kontakt-paar">
            {(["a", "b"] as const).map((seite) => (
              <label key={seite} className="kontakt-seite">
                <input type="radio" name="bleibt" checked={bleibt === seite} disabled={paar[seite].archiviert} onChange={() => setBleibt(seite)} />
                <span>
                  <strong>{paar[seite].name}</strong>
                  <span className="small muted">
                    {[paar[seite].kundennummer, paar[seite].rollen, paar[seite].archiviert && "archiviert"].filter(Boolean).join(" · ")}
                  </span>
                  <span className="small muted">{aufzaehlung(paar[seite].bleibt) || "Keine Belege"}</span>
                </span>
              </label>
            ))}
          </div>
        </FieldGroup>
      </section>
      <section className="card stack" aria-labelledby="angaben">
        <h2 id="angaben">Welche Angaben gelten?</h2>
        {paar.unterschiede.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Die Angaben sind gleich.
          </p>
        ) : (
          <div className="table">
            {paar.unterschiede.map((zeile) => (
              <fieldset key={zeile.feld} className="fieldset-plain table-row vergleich-zeile">
                <legend className="visually-hidden">{zeile.label}</legend>
                <span className="small muted" aria-hidden="true">
                  {zeile.label}
                </span>
                {(["a", "b"] as const).map((seite) => (
                  <label key={seite} className="checkbox">
                    <input
                      type="radio"
                      name={`feld-${zeile.feld}`}
                      checked={gilt(zeile) === seite}
                      onChange={() => setWahl((alt) => ({ ...alt, [zeile.feld]: seite }))}
                    />
                    <span className={zeile[seite] ? undefined : "muted"}>{zeile[seite] || "keine Angabe"}</span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          E-Mail-Adressen, Telefonnummern, Bankverbindungen und weitere Anschriften kommen von beiden.
        </p>
      </section>
      <section className="card stack" aria-labelledby="folgen">
        <h2 id="folgen">Was geschieht</h2>
        <dl className="facts">
          <dt>Wandert zu {ziel.name}</dt>
          <dd>{aufzaehlung(quelle.wandert) || "nichts"}</dd>
          <dt>Bleibt, wie es ist</dt>
          <dd>{[aufzaehlung(quelle.bleibt), ...quelle.personenkonten].filter(Boolean).join(", ") || "nichts"}</dd>
        </dl>
        <p className="small muted" style={{ margin: 0 }}>
          Festgeschriebene Belege behalten Name und Anschrift, mit denen sie entstanden sind, und zählen ab dann zu {ziel.name}. {quelle.name} steht danach im
          Archiv.
        </p>
        <div className="actions">
          <Link to="/kontakte" className="btn">
            Abbrechen
          </Link>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setFrage(true)}>
            Zusammenführen
          </button>
        </div>
      </section>
      <ConfirmDialog
        open={frage}
        title="Kontakte zusammenführen?"
        confirmLabel="Zusammenführen"
        onConfirm={() => {
          setFrage(false);
          zusammenfuehren();
        }}
        onClose={() => setFrage(false)}
      >
        <p>
          {quelle.name} geht in {ziel.name} auf. Das lässt sich nicht rückgängig machen.
        </p>
      </ConfirmDialog>
    </>
  );
}
