import { formatEuro } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { VortragDialog } from "../../../components/lohn/VortragDialog.tsx";
import { MonthPicker } from "../../../components/MonthPicker.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status } from "../../../components/Status.tsx";
import { formatDate } from "../../../lib/format.ts";
import { formatMonthLabel, formatMonthValue } from "../../../lib/month-picker.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getUmstieg, saveUmstiegFn } from "../../../server/functions/lohn-umstieg.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Personal › Lohn › Umstieg: von einem anderen Lohnprogramm wechseln (docs/lohn-umstieg.md) */

export const Route = createFileRoute("/_app/lohn/umstieg")({
  loader: () => getUmstieg(),
  head: () => ({ meta: [{ title: tabTitel("Umstieg beim Lohn") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: UmstiegPage,
});

type Data = Awaited<ReturnType<typeof getUmstieg>>;
type Schritt = Data["erledigt"][number];

function UmstiegPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const save = useServerFn(saveUmstiegFn);
  const { busy, notice, run } = useAction();
  const speichern = (teil: Partial<{ ersterMonat: string; erledigt: Schritt[] }>) =>
    void run(async () => {
      await save({ data: { ersterMonat: data.ersterMonat, erledigt: data.erledigt, ...teil } });
      await router.invalidate({ sync: true });
    });
  const vormonat = data.bisMonat === 0 ? formatMonthValue(data.jahr - 1, 12) : formatMonthValue(data.jahr, data.bisMonat);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Umstieg
          </div>
          <h1>Umstieg beim Lohn</h1>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Du kommst von einem anderen Lohnprogramm oder von deiner Steuerberatung? Hier siehst du, was dort noch zu tun ist und welche Werte OpenBuch braucht.
          Am einfachsten ist der Wechsel zum Januar.
        </p>
        <section className="card stack" aria-labelledby="umstieg-beginn">
          <h2 id="umstieg-beginn" style={{ margin: 0 }}>
            Beginn
          </h2>
          <div className="form-row cols-2">
            <Field label="Erster Monat in OpenBuch" hint={`Bis ${formatMonthLabel(vormonat)} rechnet das bisherige Programm ab.`}>
              {(control) => <MonthPicker {...control} value={data.ersterMonat} disabled={busy} onChange={(ersterMonat) => speichern({ ersterMonat })} />}
            </Field>
          </div>
          <NoticeBanner notice={notice} />
        </section>
        <Bisheriges
          data={data}
          vormonat={formatMonthLabel(vormonat)}
          busy={busy}
          onWechsel={(schritt, an) => speichern({ erledigt: an ? [...data.erledigt, schritt] : data.erledigt.filter((s) => s !== schritt) })}
        />
        <Einrichten data={data} />
        <Werte data={data} vormonat={vormonat} />
      </div>
    </>
  );
}

function Bisheriges(props: { data: Data; vormonat: string; busy: boolean; onWechsel: (schritt: Schritt, an: boolean) => void }) {
  const schritte: { key: Schritt; titel: string; text: string }[] = [
    {
      key: "abrechnungen",
      titel: `Alle Monate bis ${props.vormonat} abschließen`,
      text: "Auch offene Korrekturen: OpenBuch kann nur Abrechnungen berichtigen, die es selbst erstellt hat.",
    },
    {
      key: "meldungen",
      titel: `Lohnsteuer-Anmeldung und Beitragsnachweise bis ${props.vormonat} senden`,
      text: "Dazu alle Meldungen zu Eintritten, Austritten und Unterbrechungen aus dieser Zeit.",
    },
    {
      key: "abmeldung",
      titel: "Beschäftigte wegen des Programmwechsels abmelden",
      text: "Bietet das Programm die Abmeldung mit Grund 36 an, nutze sie bei einem Wechsel im laufenden Jahr. OpenBuch bereitet dann die Anmeldung mit Grund 13 vor.",
    },
    {
      key: "unfallversicherung",
      titel: "Lohnnachweis an die Berufsgenossenschaft senden",
      text: "Mit Grund UV06 für die dort abgerechneten Monate, spätestens sechs Wochen nach dem Wechsel. Den Rest des Jahres meldest du ab OpenBuch mit einem eigenen Lohnnachweis.",
    },
    {
      key: "unterlagen",
      titel: "Unterlagen sichern",
      text: "Lohnkonten, Lohnjournale, Beitragsabrechnungen und Meldebescheinigungen aller Beschäftigten, auch der ausgetretenen. Lohnkonten hebst du sechs Jahre auf (§ 41 Abs. 1 EStG).",
    },
  ];
  return (
    <section className="card stack" aria-labelledby="umstieg-bisher">
      <h2 id="umstieg-bisher" style={{ margin: 0 }}>
        Im bisherigen Programm
      </h2>
      <ul className="lohn-verlauf">
        {schritte.map((s) => (
          <li key={s.key}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={props.data.erledigt.includes(s.key)}
                disabled={props.busy}
                onChange={(e) => props.onWechsel(s.key, e.target.checked)}
              />
              <span>
                <strong>{s.titel}</strong>
                <span className="small muted" style={{ display: "block" }}>
                  {s.text}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Punkt({ fertig, titel, children }: { fertig: boolean; titel: string; children: ReactNode }) {
  return (
    <li>
      <div>
        <strong>{titel}</strong>
        <p className="small muted">{children}</p>
      </div>
      <Status tone={fertig ? "ok" : "warn"}>{fertig ? "Erledigt" : "Offen"}</Status>
    </li>
  );
}

function Einrichten({ data }: { data: Data }) {
  const personen = data.personen.length;
  return (
    <section className="card stack" aria-labelledby="umstieg-einrichten">
      <h2 id="umstieg-einrichten" style={{ margin: 0 }}>
        In OpenBuch
      </h2>
      <ul className="lohn-verlauf">
        <Punkt fertig={data.betriebsdaten} titel="Betriebsnummer und Ansprechpartner">
          <Link to="/einstellungen" search={{ bereich: "lohn" }}>
            Einstellungen › Lohn
          </Link>
          , dort auch die Angaben zur Unfallversicherung.
        </Punkt>
        <Punkt fertig={data.kassenAngelegt} titel="Krankenkassen mit ihren Sätzen">
          <Link to="/lohn/krankenkassen">Personal › Krankenkassen</Link>. Die Sätze stehen auch auf dem letzten Beitragsnachweis des bisherigen Programms.
        </Punkt>
        <Punkt fertig={personen > 0} titel="Beschäftigte">
          <Link to="/csv-import" search={{ art: "mitarbeiter" }}>
            Aus einer CSV-Datei übernehmen
          </Link>{" "}
          oder <Link to="/lohn/mitarbeiter/neu">einzeln anlegen</Link>
          {personen > 0 && `. Angelegt: ${personen}`}.
        </Punkt>
      </ul>
    </section>
  );
}

const STATUS = {
  "nicht-noetig": <Status>Nicht nötig</Status>,
  fehlt: <Status tone="warn">Fehlt</Status>,
  eingetragen: <Status tone="ok">Eingetragen</Status>,
};

/** Wer Werte der Monate vor dem Beginn braucht */
function Werte({ data, vormonat }: { data: Data; vormonat: string }) {
  const [offen, setOffen] = useState<string | null>(null);
  const person = data.personen.find((p) => p.id === offen);
  return (
    <section className="card stack" aria-labelledby="umstieg-werte">
      <h2 id="umstieg-werte" style={{ margin: 0 }}>
        Werte von Januar bis {formatMonthLabel(vormonat)}
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        {data.bisMonat === 0
          ? `Beim Beginn im Januar fängt alles bei null an. Zahlst du bis März Einmalzahlungen wie einen Bonus, trag bei der Person die Werte zur Sozialversicherung für ${data.jahr - 1} ein (Märzklausel).`
          : "Daraus werden eine Lohnsteuerbescheinigung für das ganze Jahr, die richtige Steuer auf Einmalzahlungen und vollständige Jahresmeldungen. Ändern kannst du die Werte jederzeit; eine schon übermittelte Bescheinigung zeigt danach an, dass sie eine Korrektur braucht."}
      </p>
      {data.personen.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Noch niemand angelegt.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {data.personen.map((p) => (
            <li key={p.id}>
              <div>
                <Link to="/lohn/mitarbeiter/$id" params={{ id: p.id }}>
                  {p.name}
                </Link>
                <p className="small muted">
                  {p.vortrag
                    ? `Bis ${formatMonthLabel(formatMonthValue(p.vortrag.jahr, p.vortrag.bisMonat!))}${p.vortrag.werte.arbeitslohn > 0 ? `, Bruttoarbeitslohn ${formatEuro(p.vortrag.werte.arbeitslohn)}` : ""}`
                    : `Beschäftigt seit ${formatDate(p.eintritt)}`}
                </p>
              </div>
              <div className="actions" style={{ alignItems: "center" }}>
                {STATUS[p.status]}
                {data.bisMonat > 0 && p.status !== "nicht-noetig" && (
                  <button type="button" className="btn btn-sm" onClick={() => setOffen(p.id)}>
                    {p.vortrag ? "Ändern" : "Eintragen"}
                    <span className="visually-hidden"> für {p.name}</span>
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {person && <VortragDialog key={person.id} person={person} vortrag={person.vortrag} monat={vormonat} onClose={() => setOffen(null)} />}
    </section>
  );
}
