import { currentMonth, datumText, formatEuro, monatsname } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { stundenText } from "../../../components/lohn/bezug.ts";
import { KartenKopf } from "../../../components/lohn/KartenKopf.tsx";
import { AntragKarte } from "../../../components/lohn-kurzarbeit/AntragKarte.tsx";
import { type KurzarbeitMonat, MonatDialog, type Person } from "../../../components/lohn-kurzarbeit/MonatDialog.tsx";
import { GRUNDLAGE, type KurzarbeitDaten, type Zeitraum, ZeitraumDialog } from "../../../components/lohn-kurzarbeit/ZeitraumDialog.tsx";
import { Status } from "../../../components/Status.tsx";
import { JahrAuswahl, MonatAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { IM_KALENDERJAHR, naheJahre, zeitraumSchritt } from "../../../lib/jahre.ts";
import { formatMonthValue, parseMonth } from "../../../lib/month-picker.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getKurzarbeit } from "../../../server/functions/lohn-kurzarbeit.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Kurzarbeit: Anzeige und Bescheid, Ausfall je Person und Monat, Antrag (docs/lohn-kurzarbeit.md) */

export const Route = createFileRoute("/_app/lohn/kurzarbeit")({
  validateSearch: z.object({ monat: z.optional(z.string().check(z.regex(/^20\d\d-(0[1-9]|1[0-2])$/))) }),
  loaderDeps: ({ search }) => ({ monat: search.monat ?? formatMonthValue(currentMonth().year, currentMonth().month) }),
  loader: ({ deps }) => getKurzarbeit({ data: deps.monat }),
  head: () => ({ meta: [{ title: tabTitel("Kurzarbeit") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KurzarbeitPage,
});

const monatText = (tag: string) => {
  const { year, month } = parseMonth(tag.slice(0, 7))!;
  return monatsname(year, month);
};

function ZeitraumStatus({ z: k }: { z: Zeitraum }) {
  if (k.bescheidAm) return <Status tone="ok">Anerkannt</Status>;
  return (
    <Status tone="warn" emphasis="notice">
      {k.angezeigtAm ? "Bescheid fehlt" : "Anzeige fehlt"}
    </Status>
  );
}

function Zeitraeume({ data, onAendern }: { data: KurzarbeitDaten; onAendern: (z: Zeitraum) => void }) {
  return (
    <section className="card stack" aria-labelledby="zeitraeume-heading">
      <KartenKopf id="zeitraeume-heading" titel="Anzeige und Bescheid" />
      <ul className="lohn-verlauf">
        {data.zeitraeume.map((k) => (
          <li key={k.id}>
            <div>
              <strong>{k.abteilung || "Ganzer Betrieb"}</strong>
              <p className="small">
                {k.bis ? `${monatText(k.von)} bis ${monatText(k.bis)}` : `Seit ${monatText(k.von)}`}, {GRUNDLAGE[k.grundlage]}
                {k.kugNummer && `, ${k.kugNummer}`}
                {k.ausfallNummer && ` ${k.ausfallNummer}`}
              </p>
              {!k.angezeigtAm && (
                <p className="small">
                  Zeig den Arbeitsausfall noch in diesem Monat bei der Agentur für Arbeit an, sonst gibt es für ihn kein Geld. Trag dann den Tag hier ein.
                </p>
              )}
              {k.angezeigtAm && !k.bescheidAm && (
                <p className="small">Angezeigt am {datumText(k.angezeigtAm)}. Trag den Bescheid mit seinen Nummern ein, sobald er da ist.</p>
              )}
            </div>
            <div className="actions">
              <ZeitraumStatus z={k} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAendern(k)}>
                Ändern<span className="visually-hidden">: {k.abteilung || "Ganzer Betrieb"}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PersonZeile({ p, onOeffnen }: { p: Person; onOeffnen: () => void }) {
  const k = p.ergebnis;
  const mitFeiertag = p.eintrag !== null && p.eintrag.feiertag > 0;
  return (
    <li>
      <div>
        <strong>{p.name}</strong>
        {p.eintrag ? (
          <p className="small">
            {stundenText(p.eintrag.ausfall + p.eintrag.krank)} von {stundenText(p.eintrag.sollStunden)} Std. ausgefallen
            {k &&
              `, ${mitFeiertag ? "Lohn mit vollem Feiertag" : "Lohn"} ${formatEuro(k.ist)} statt ${formatEuro(k.soll)}, Kurzarbeitergeld ${formatEuro(k.kug)}`}
            {k && k.krankengeld > 0 && `, Krankengeld ${formatEuro(k.krankengeld)}`}
            {mitFeiertag && `. Für ${stundenText(p.eintrag.feiertag)} Std. Feiertag zahlst du nur so viel wie das Kurzarbeitergeld.`}
          </p>
        ) : (
          <p className="small muted">Voller Lohn</p>
        )}
        {p.meldung && <p className="small text-danger">{p.meldung}</p>}
        {p.eintrag && p.austritt && (
          <p className="small">
            Die Beschäftigung endet am {datumText(p.austritt)}. Ab einer Kündigung oder einem Aufhebungsvertrag gibt es kein Kurzarbeitergeld mehr, bei einer
            Befristung schon.
          </p>
        )}
      </div>
      <div className="actions">
        {p.eintrag && (p.fest ? <Status tone="ok">Festgeschrieben</Status> : <Status draft>Offen</Status>)}
        {!p.fest && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOeffnen}>
            {p.eintrag ? "Ändern" : "Ausfall eintragen"}
            <span className="visually-hidden">: {p.name}</span>
          </button>
        )}
      </div>
    </li>
  );
}

function Ausfall({ data, m, name, onOeffnen }: { data: KurzarbeitDaten; m: KurzarbeitMonat; name: string; onOeffnen: (p: Person) => void }) {
  const { erfordernis: f, dauer } = m;
  const mitAusfall = m.personen.some((p) => p.eintrag);
  return (
    <section className="card stack" aria-labelledby={`ausfall-${m.id}`}>
      <KartenKopf id={`ausfall-${m.id}`} titel={`Ausfall im ${data.name}${name}`} />
      {m.personen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          In diesem Monat ist niemand sozialversicherungspflichtig beschäftigt. Für Minijobs gibt es kein Kurzarbeitergeld.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {m.personen.map((p) => (
            <PersonZeile key={p.id} p={p} onOeffnen={() => onOeffnen(p)} />
          ))}
        </ul>
      )}
      {mitAusfall && (
        <>
          <p className="small" style={{ margin: 0 }}>
            {dauer.nummer > dauer.hoechstens
              ? `Die Bezugsdauer von höchstens ${dauer.hoechstens} Monaten ist ausgeschöpft.`
              : `${dauer.nummer}. Monat mit Kurzarbeitergeld, höchstens ${dauer.hoechstens} am Stück${dauer.hoechstens > 12 ? ", ab Januar 2027 nur noch 12" : ""}.`}
          </p>
          {!f.erfuellt && (
            <div className="banner banner-warn" role="note">
              Mindestens {f.noetig === 1 ? "eine Person muss" : `${f.noetig} Personen müssen`} mehr als 10 % ihres Lohns verlieren, sonst zahlt die Agentur für
              Arbeit nichts (ein Drittel der Beschäftigten, § 96 SGB III). Bisher {f.betroffen === 1 ? "ist es eine" : `sind es ${f.betroffen}`}.
            </div>
          )}
        </>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Trag die Stunden aus der Arbeitszeiterfassung ein. Danach rechnest du den Monat unter <Link to="/lohn">Lohn</Link> ab.
      </p>
    </section>
  );
}

const SCHRITTE = [
  "Prüf, ob mindestens ein Drittel der Beschäftigten mehr als 10 % Lohn verliert und der Ausfall vorübergeht und nicht zu vermeiden ist.",
  "Vereinbare die Kurzarbeit, mit dem Betriebsrat oder mit jeder Person einzeln, und halte es schriftlich fest.",
  "Zeig den Ausfall bei der Agentur für Arbeit an, noch in dem Monat, in dem er beginnt. Kurzarbeitergeld gibt es frühestens ab diesem Monat.",
  "Trag hier jeden Monat die ausgefallenen Stunden ein und rechne den Lohn ab. Du zahlst das Kurzarbeitergeld aus.",
  "Beantrag die Erstattung bis drei Monate nach jedem Monat. OpenBuch stellt die Liste dafür zusammen.",
];

function KurzarbeitPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [zeitraum, setZeitraum] = useState<{ zeitraum: Zeitraum | null } | null>(null);
  const [person, setPerson] = useState<{ id: string; person: Person } | null>(null);
  const { year, month } = parseMonth(data.monat)!;
  const zurueck = zeitraumSchritt({ jahr: year, code: month }, -1, IM_KALENDERJAHR);
  const vor = zeitraumSchritt({ jahr: year, code: month }, 1, IM_KALENDERJAHR);
  const suche = (jahr: number, monat: number) => ({ monat: formatMonthValue(jahr, monat) });
  const abteilung = (id: string) => data.zeitraeume.find((z) => z.id === id)?.abteilung;
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Kurzarbeit</h1>
          <p className="muted" style={{ margin: 0 }}>
            Fehlt vorübergehend Arbeit, ersetzt die Agentur für Arbeit einen Teil des ausgefallenen Lohns.
          </p>
        </div>
        <div className="actions">
          {data.zeitraeume.length > 0 && (
            <Zeitraumwahl
              label="Monat wählen"
              zurueck={zurueck ? { label: zurueck.label, link: { to: "/lohn/kurzarbeit", search: suche(zurueck.ziel.jahr, zurueck.ziel.code) } } : null}
              vor={vor ? { label: vor.label, link: { to: "/lohn/kurzarbeit", search: suche(vor.ziel.jahr, vor.ziel.code) } } : null}
            >
              <MonatAuswahl monat={month} onWahl={(monat) => void navigate({ to: "/lohn/kurzarbeit", search: suche(year, monat) })} />
              <JahrAuswahl jahr={year} jahre={naheJahre(year)} onWahl={(jahr) => void navigate({ to: "/lohn/kurzarbeit", search: suche(jahr, month) })} />
            </Zeitraumwahl>
          )}
          <button type="button" className={data.zeitraeume.length === 0 ? "btn btn-primary" : "btn"} onClick={() => setZeitraum({ zeitraum: null })}>
            Kurzarbeit einrichten
          </button>
        </div>
      </div>
      <div className="stack">
        {data.zeitraeume.length === 0 && (
          <section className="card stack" aria-labelledby="ablauf-heading">
            <KartenKopf id="ablauf-heading" titel="So läuft es ab" />
            <ol style={{ margin: 0, paddingInlineStart: "1.25rem" }}>
              {SCHRITTE.map((schritt) => (
                <li key={schritt}>{schritt}</li>
              ))}
            </ol>
            <p className="small muted" style={{ margin: 0 }}>
              Saison-Kurzarbeitergeld im Baugewerbe und Transfer-Kurzarbeitergeld rechnet OpenBuch nicht.
            </p>
          </section>
        )}
        {data.zeitraeume.length > 0 && <Zeitraeume data={data} onAendern={(z) => setZeitraum({ zeitraum: z })} />}
        {data.monate.map((m) => (
          <Ausfall
            key={`${m.id}-${data.monat}`}
            data={data}
            m={m}
            name={abteilung(m.id) ? `, ${abteilung(m.id)}` : ""}
            onOeffnen={(p) => setPerson({ id: m.id, person: p })}
          />
        ))}
        {data.monate.map((m) => (m.personen.some((p) => p.eintrag) || m.antrag ? <AntragKarte key={`${m.id}-${data.monat}`} data={data} m={m} /> : null))}
        {data.zeitraeume.length > 0 && data.monate.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>
            Im {data.name} ist keine Kurzarbeit eingetragen.
          </p>
        )}
      </div>
      {zeitraum && <ZeitraumDialog key={zeitraum.zeitraum?.id ?? "neu"} zeitraum={zeitraum.zeitraum} monat={data.monat} onClose={() => setZeitraum(null)} />}
      {person && (
        <MonatDialog
          key={person.person.id}
          kurzarbeitId={person.id}
          monat={data.monat}
          monatsname={data.name}
          person={person.person}
          onClose={() => setPerson(null)}
        />
      )}
    </>
  );
}
