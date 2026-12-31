import { tabTitel } from "../../../../lib/tab-titel.ts";
import { Link, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { currentMonth, currentYear, formatEuro, isGmbhOderUg } from "@haben/core";
import { useState } from "react";
import { aenderungen } from "../../../../components/lohn/lohnwerte-text.ts";
import { GiltAb, LohndatenVerlauf, MitarbeiterAktionen, vorgeschlageneGeltung } from "../../../../components/lohn/MitarbeiterVerlauf.tsx";
import { Bezuege } from "../../../../components/lohn/Bezuege.tsx";
import { Pfaendungen } from "../../../../components/lohn/Pfaendungen.tsx";
import { Vortraege } from "../../../../components/lohn/Vortraege.tsx";
import { LohnVermerke } from "../../../../components/LohnVermerke.tsx";
import { beschaeftigungsartenFor, MitarbeiterForm } from "../../../../components/MitarbeiterForm.tsx";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { formatDate } from "../../../../lib/format.ts";
import { formatMonthLabel, formatMonthValue } from "../../../../lib/month-picker.ts";
import { useAction } from "../../../../lib/use-action.ts";
import { UnterlagenZugang } from "../../../../openbuch/lohn/UnterlagenZugang.tsx";
import { getKassenAuswahl } from "../../../../server/functions/krankenkassen.ts";
import { getMitarbeiter, saveMitarbeiterFn } from "../../../../server/functions/lohn.ts";

export const Route = createFileRoute("/_app/lohn/mitarbeiter/$id")({
  loader: async ({ params }) => {
    const [mitarbeiter, kassen] = await Promise.all([getMitarbeiter({ data: params.id }), getKassenAuswahl()]);
    if (!mitarbeiter) throw notFound();
    return { ...mitarbeiter, kassen };
  },
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(loaderData ? `${loaderData.vorname} ${loaderData.nachname}` : "Mitarbeiter") }] }),
  component: MitarbeiterPage,
});

function MitarbeiterPage() {
  const m = Route.useLoaderData();
  const router = useRouter();
  const save = useServerFn(saveMitarbeiterFn);
  const aktion = useAction();
  const { busy, notice, run } = aktion;
  const [gespeichert, setGespeichert] = useState(0);
  const [geltung, setGeltung] = useState(() => vorgeschlageneGeltung(m.letzteAbrechnung));
  async function neuLaden() {
    await router.invalidate();
    setGespeichert((n) => n + 1);
  }
  const gesellschaft = isGmbhOderUg(Route.useRouteContext().rechtsform);
  const jahr = currentYear();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Personalnummer {m.personalnummer}
          </div>
          <h1>
            {m.vorname} {m.nachname}
          </h1>
        </div>
        <div className="actions">
          <Link to="/lohn/abwesenheiten/$id" params={{ id: m.id }} className="btn">
            Abwesenheiten
          </Link>
          <Link to="/lohn/personalakte" search={{ person: m.id }} className="btn">
            Personalakte
          </Link>
          {m.austritt && (
            <Link to="/lohn/arbeitsbescheinigung/$id" params={{ id: m.id }} className="btn">
              Arbeitsbescheinigung
            </Link>
          )}
          <a className="btn" href={`/api/lohn/lohnkonto/${m.id}/${jahr}/pdf`}>
            Lohnkonto {jahr} (PDF)
          </a>
          <a className="btn" href={`/api/lohn/lohnkonto/${m.id}/${jahr}/csv`}>
            Lohnkonto {jahr} (CSV)
          </a>
          <MitarbeiterAktionen m={m} aktion={aktion} neuLaden={neuLaden} />
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          {m.austritt && `Beschäftigt bis ${formatDate(m.austritt)}. `}
          Das Formular zeigt den Stand des laufenden Monats. Festgeschriebene Abrechnungen behalten den Stand, mit dem sie gerechnet sind; Entwürfe rechnest du
          nach einer Änderung neu.
        </p>
        <MitarbeiterForm
          initial={m}
          arten={beschaeftigungsartenFor(gesellschaft, m.art)}
          kassen={m.kassen}
          kurzfristigVorher={m.kurzfristigVorher}
          submitLabel="Speichern"
          busy={busy}
          stand={JSON.stringify([gespeichert, m.lohnwerte, m.angaben, m.eintritt, m.austritt, m.kassen])}
          vorKnopf={(werte) => <GiltAb m={m} werte={werte} geltung={geltung} onChange={setGeltung} />}
          onSubmit={({ angaben, ...werte }) => {
            const ab = geltung.art === "ab" && aenderungen(m.lohnwerte, werte).length > 0 ? geltung.monat : null;
            void run(
              async () => {
                await save({ data: { id: m.id, data: werte, gueltigAb: ab, angaben } });
                await neuLaden();
              },
              ab ? `Gespeichert. Die Änderung gilt ab ${formatMonthLabel(ab)}.` : "Stammdaten gespeichert.",
            );
          }}
        />
        <NoticeBanner notice={notice} />
        <section className="card stack" aria-label="Bezüge und Abzüge">
          {m.vorschuss > 0 && (
            <p className="small muted" style={{ margin: 0 }}>
              Offener Vorschuss: {formatEuro(m.vorschuss)}.{" "}
              {m.ohneLohn ? "Es kommt kein Lohn mehr, der ihn verrechnet." : "Er wird mit dem nächsten Lohn verrechnet."}
            </p>
          )}
          {m.ohneLohn && m.korrekturen !== 0 && (
            <div className="banner banner-warn" role="note">
              <span>
                Aus einer Korrektur sind noch {formatEuro(Math.abs(m.korrekturen))} {m.korrekturen > 0 ? "zu zahlen" : "zurückzuzahlen"}, es kommt aber kein
                Lohn mehr. Gleich den Unterschied unter <Link to="/lohn/korrekturen">Korrekturen</Link> getrennt aus.
              </span>
            </div>
          )}
          <Bezuege
            person={{ ...m, name: `${m.vorname} ${m.nachname}` }}
            arten={m.arten}
            bezuege={[...m.bezuege].reverse()}
            monat={formatMonthValue(currentMonth().year, currentMonth().month)}
            mitMonat
          />
        </section>
        <LohndatenVerlauf m={m} aktion={aktion} neuLaden={neuLaden} />
        <Pfaendungen
          person={{ id: m.id, name: `${m.vorname} ${m.nachname}` }}
          pfaendungen={m.pfaendungen}
          monat={vorgeschlageneGeltung(m.letzteAbrechnung).monat}
        />
        <Vortraege
          person={{
            ...m,
            name: `${m.vorname} ${m.nachname}`,
            privat: m.krankenversicherung === "privat",
            betriebsrente: m.vorsorge.length > 0,
          }}
          vortraege={m.vortraege}
        />
        <LohnVermerke id={m.id} vermerke={m.lohnVermerke} />
        <UnterlagenZugang person={m} />
      </div>
    </>
  );
}
