import { ABWESENHEITSARTEN, kalenderjahr, monatsgrenzen, monatsname, tageText, tageVon } from "@haben/core";
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import type { Eintrag, Stand } from "../../../../components/abwesenheiten/angaben.ts";
import { AbwesenheitDialog } from "../../../../components/abwesenheiten/AbwesenheitDialog.tsx";
import { dauer, kindKrankText, lohnText, zeitText, zelle, zuschussText } from "../../../../components/abwesenheiten/kalender.ts";
import { KalenderTabelle, Legende } from "../../../../components/abwesenheiten/KalenderTabelle.tsx";
import { UrlaubsKarte } from "../../../../components/abwesenheiten/UrlaubsKarte.tsx";
import { ZuKorrigieren } from "../../../../components/abwesenheiten/ZuKorrigieren.tsx";
import { JahrAuswahl } from "../../../../components/Zeitraumwahl.tsx";
import { useRecht } from "../../../../openbuch/rechte/use-recht.tsx";
import { formatDate } from "../../../../lib/format.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { getAbwesenheiten } from "../../../../server/functions/lohn-abwesenheiten.ts";
import styles from "../../../../styles/auswertungen.css?url";

/* Lohn › Abwesenheiten › Person: Urlaubskonto, Einträge mit Lohnfortzahlung und das Jahr als Kalender (docs/lohn-abwesenheiten.md) */

export const Route = createFileRoute("/_app/lohn/abwesenheiten/$id")({
  validateSearch: z.object({ jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))) }),
  loader: async ({ params }) => {
    const stand = await getAbwesenheiten({ data: params.id });
    if (!stand) throw notFound();
    return stand;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Abwesenheiten ${loaderData.person.name}` : "Abwesenheiten") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: PersonPage,
});

/** Für sie will die Krankenkasse etwas wissen */
const MIT_BESCHEINIGUNG: readonly string[] = ["krank", "krank_ohne_lohn", "kind_krank", "mutterschutz"];

function Eintraege({ stand, onAendern }: { stand: Stand; onAendern: (e: Eintrag) => void }) {
  const darf = useRecht("lohn");
  const feiertage = new Map(stand.feiertage.map((f) => [f.tag, f.name]));
  if (stand.abwesenheiten.length === 0)
    return (
      <p className="muted" style={{ margin: 0 }}>
        Noch nichts eingetragen.
      </p>
    );
  return (
    <ul className="lohn-verlauf">
      {stand.abwesenheiten.map((a) => {
        const { label } = ABWESENHEITSARTEN[a.art];
        const d = dauer(a, stand.person, feiertage);
        const halbe = (a.halbErster ? 0.5 : 0) + (a.halbLetzter ? 0.5 : 0);
        const lohn = lohnText(
          a,
          stand.fortzahlung.find((f) => f.id === a.id),
        );
        const zuschuss = zuschussText(stand.zuschuesse.find((z) => z.abwesenheitId === a.id));
        const angaben = [
          zeitText(a),
          ...(d ? [`${tageText((d.arbeit - halbe) * 10)} ${d.arbeit - halbe === 1 ? "Arbeitstag" : "Arbeitstage"}`] : []),
          ...(a.bescheinigungAb ? ["mit Attest"] : []),
          ...(a.angaben.kind ? [a.angaben.kind] : []),
          ...(a.angaben.geburt ? [`Geburt am ${formatDate(a.angaben.geburt)}`] : a.angaben.termin ? [`Termin am ${formatDate(a.angaben.termin)}`] : []),
          ...(a.notiz ? [a.notiz] : []),
        ];
        return (
          <li key={a.id}>
            <div>
              <strong>{label}</strong>
              <p className="small">{angaben.join(", ")}</p>
              {lohn && <p className="small muted">{lohn}</p>}
              {zuschuss && <p className="small muted">{zuschuss}</p>}
            </div>
            <div className="actions">
              {MIT_BESCHEINIGUNG.includes(a.art) && (
                <Link to="/lohn/krankmeldung/$id" params={{ id: a.id }} className="btn btn-ghost btn-sm">
                  Bescheinigungen
                  <span className="visually-hidden">
                    : {label}, {zeitText(a)}
                  </span>
                </Link>
              )}
              {darf && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAendern(a)}>
                  Ändern
                  <span className="visually-hidden">
                    : {label}, {zeitText(a)}
                  </span>
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Jahreskalender({ stand, jahr }: { stand: Stand; jahr: number }) {
  const navigate = useNavigate({ from: Route.fullPath });
  const feiertage = new Map(stand.feiertage.map((f) => [f.tag, f.name]));
  const person = { ...stand.person, abwesenheiten: stand.abwesenheiten, ohneLohn: stand.fortzahlung.flatMap((f) => f.ohneLohn) };
  const heute = kalenderjahr(stand.heute);
  const zeilen = Array.from({ length: 12 }, (_, i) => {
    const { erster, letzter } = monatsgrenzen(jahr, i + 1);
    return { key: erster, kopf: monatsname(jahr, i + 1).split(" ")[0], zellen: tageVon(erster, letzter).map((tag) => zelle(tag, person, feiertage)) };
  });
  return (
    <section className="card stack" aria-labelledby="jahr-heading">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h2 id="jahr-heading" style={{ margin: 0 }}>
          Kalender {jahr}
        </h2>
        <JahrAuswahl
          jahr={jahr}
          jahre={[...new Set([heute + 1, heute, heute - 1, jahr])]}
          onWahl={(neu) => void navigate({ search: { jahr: neu }, replace: true, resetScroll: false })}
        />
      </div>
      <KalenderTabelle label={`Tage im Jahr ${jahr}`} kopf="Monat" zeilen={zeilen} />
      <Legende arten={stand.abwesenheiten.map((a) => a.art)} />
    </section>
  );
}

function PersonPage() {
  const stand = Route.useLoaderData();
  const { jahr } = Route.useSearch();
  const darf = useRecht("lohn");
  const [dialog, setDialog] = useState<{ eintrag: Eintrag | null } | null>(null);
  const [monate, setMonate] = useState<string[]>([]);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/abwesenheiten">Abwesenheiten</Link>
          </div>
          <h1>{stand.person.name}</h1>
        </div>
        <div className="actions">
          <Link to="/lohn/mitarbeiter/$id" params={{ id: stand.person.id }} className="btn">
            Stammdaten
          </Link>
          {darf && (
            <button type="button" className="btn btn-primary" onClick={() => setDialog({ eintrag: null })}>
              Abwesenheit eintragen
            </button>
          )}
        </div>
      </div>
      <div className="stack">
        <ZuKorrigieren monate={monate} />
        <section className="card stack" aria-labelledby="eintraege-heading">
          <h2 id="eintraege-heading" style={{ margin: 0 }}>
            Abwesenheiten
          </h2>
          {stand.person.art === "ggf" && (
            <p className="small muted" style={{ margin: 0 }}>
              Für Gesellschafter-Geschäftsführer gelten die sechs Wochen Lohnfortzahlung nicht. Wie lange das Gehalt bei Krankheit weiterläuft, steht im
              Vertrag; OpenBuch kürzt nichts von selbst.
            </p>
          )}
          {stand.kindKrank.map((k) => (
            <p key={k.jahr} className="small muted" style={{ margin: 0 }}>
              {kindKrankText(k)}
            </p>
          ))}
          <Eintraege stand={stand} onAendern={(eintrag) => setDialog({ eintrag })} />
        </section>
        <UrlaubsKarte stand={stand} />
        <Jahreskalender stand={stand} jahr={jahr ?? kalenderjahr(stand.heute)} />
      </div>
      {dialog && (
        <AbwesenheitDialog
          key={dialog.eintrag?.id ?? "neu"}
          personen={[{ ...stand.person, eintraege: stand.abwesenheiten, kinder: stand.kinder }]}
          eintrag={dialog.eintrag}
          onClose={() => setDialog(null)}
          onFertig={setMonate}
        />
      )}
    </>
  );
}
