import { formatEuro, monatsname } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../../components/Optionsfelder.tsx";
import { ALT_UNGEKLAERT, AltBezahlt, altBezahlt, type AltStand } from "../../../components/lohn-steuer/AltBezahlt.tsx";
import { Status } from "../../../components/Status.tsx";
import { RechtLink, useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { formatDate } from "../../../lib/format.ts";
import { formatMonthLabel } from "../../../lib/month-picker.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { belassenFn, getKorrekturen, korrekturWegFn, mehrereKorrigierenFn } from "../../../server/functions/lohn-korrektur.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Korrekturen: festgeschriebene Monate, die heute anders herauskämen, und was schon korrigiert ist (docs/lohn-korrektur.md) */

export const Route = createFileRoute("/_app/lohn/korrekturen")({
  loader: () => getKorrekturen(),
  head: () => ({ meta: [{ title: tabTitel("Lohnkorrekturen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KorrekturenPage,
});

type Data = Awaited<ReturnType<typeof getKorrekturen>>;
type Offen = Data["offen"][number];
type Erledigt = Data["erledigt"][number];

const URSACHE: Record<Offen["ursache"], string> = {
  daten: "Stammdaten geändert",
  fehlzeit: "Fehlzeit eingetragen oder geändert",
  jahreslohn: "Steuer nach dem Austritt ohne den Lohn bei anderen",
  ausgleich: "Jahresausgleich war nicht erlaubt",
  werte: "Jahreswerte jetzt endgültig",
  vormonat: "früherer Monat korrigiert",
};
const mitVorzeichen = (n: number) => `${n > 0 ? "+" : ""}${formatEuro(n)}`;
const steuer = (d: NonNullable<Offen["differenz"]>) => d.lohnsteuer + d.soli + d.kirchensteuer;
const beitraege = (d: NonNullable<Offen["differenz"]>) => d.svArbeitnehmer + d.svArbeitgeber;

function NeuZuRechnen({ offen }: { offen: Offen[] }) {
  const router = useRouter();
  const darf = useRecht("lohn");
  const korrigieren = useServerFn(mehrereKorrigierenFn);
  const lassen = useServerFn(belassenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [grund, setGrund] = useState("");
  const [weg, setWeg] = useState<"naechster_lohn" | "getrennt">("naechster_lohn");
  const [geprueft, setGeprueft] = useState(false);
  const [altStand, setAltStand] = useState<AltStand>(null);
  const auswahl = offen.filter((o) => gewaehlt.includes(o.payslipId));
  const gegenpruefen = auswahl.some((o) => o.gegenpruefen);
  const unbezahlt = auswahl.filter((o) => o.altOffen > 0 && o.differenz && o.differenz.auszahlung !== 0);
  const pruefung = useSubmitCheck({
    grund: grund.trim() ? null : "Nenn den Grund.",
    alt: unbezahlt.length > 0 && altStand === null ? ALT_UNGEKLAERT : null,
  });
  const umschalten = (id: string) => setGewaehlt((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]));
  const fertig = async () => {
    await router.invalidate({ sync: true });
    setGewaehlt([]);
    setGrund("");
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    if (gegenpruefen && !geprueft) {
      setNotice({ tone: "danger", text: "Vergleiche die neuen Beträge erst mit einem Lohnprogramm oder der Steuerberatung." });
      return;
    }
    void run(async () => {
      const r = await korrigieren({ data: { ids: gewaehlt, grund, verrechnung: weg, gegengeprueft: geprueft, ...altBezahlt(unbezahlt.length > 0, altStand) } });
      await fertig();
      const text = r.korrigiert === 1 ? "Ein Monat korrigiert." : `${r.korrigiert} Monate korrigiert.`;
      setNotice(
        r.fehler.length > 0
          ? { tone: "danger", text: `${text} Nicht korrigiert: ${r.fehler.map((f) => `${f.name}: ${f.meldung}`).join(" ")}` }
          : { tone: "ok", text, fokus: true },
      );
    });
  }
  return (
    <section className="card stack" aria-labelledby="neu-rechnen">
      <h2 id="neu-rechnen" style={{ margin: 0 }}>
        Neu zu rechnen
      </h2>
      {offen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Alle festgeschriebenen Monate seit Januar letzten Jahres passen zu den heutigen Daten.
        </p>
      ) : (
        <table className="report-table stack-table">
          <thead>
            <tr>
              {darf && (
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label="Alle auswählen"
                    checked={gewaehlt.length === offen.length}
                    onChange={(e) => setGewaehlt(e.target.checked ? offen.map((o) => o.payslipId) : [])}
                  />
                </th>
              )}
              <th scope="col">Monat</th>
              <th scope="col">Name</th>
              <th scope="col">Warum</th>
              <th scope="col" className="num">
                Lohnsteuer
              </th>
              <th scope="col" className="num">
                Beiträge
              </th>
              <th scope="col" className="num">
                Auszahlung
              </th>
            </tr>
          </thead>
          <tbody>
            {offen.map((o) => (
              <tr key={o.payslipId}>
                {darf && (
                  <td data-label="Auswählen">
                    <input
                      type="checkbox"
                      aria-label={`${monatsname(o.year, o.month)}, ${o.name}`}
                      checked={gewaehlt.includes(o.payslipId)}
                      onChange={() => umschalten(o.payslipId)}
                    />
                  </td>
                )}
                <td data-label="Monat">
                  <RechtLink to="/lohn/korrektur/$id" params={{ id: o.payslipId }}>
                    {monatsname(o.year, o.month)}
                  </RechtLink>
                </td>
                <th scope="row" data-label="Name">
                  {o.name}
                </th>
                <td data-label="Warum">
                  {URSACHE[o.ursache]}
                  {o.meldung && (
                    <span className="small muted" style={{ display: "block" }}>
                      {o.meldung}
                    </span>
                  )}
                </td>
                <td className="num" data-label="Lohnsteuer">
                  {o.differenz ? mitVorzeichen(steuer(o.differenz)) : "–"}
                </td>
                <td className="num" data-label="Beiträge">
                  {o.differenz ? mitVorzeichen(beitraege(o.differenz)) : "–"}
                </td>
                <td className="num" data-label="Auszahlung">
                  {o.differenz ? mitVorzeichen(o.differenz.auszahlung) : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {auswahl.length > 0 && (
        <form ref={pruefung.form} noValidate className="stack" onSubmit={absenden}>
          <Field label="Grund" hint="Steht an jeder gewählten Abrechnung, etwa „Steuerklasse rückwirkend geändert“" error={pruefung.error("grund")}>
            {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={500} autoComplete="off" />}
          </Field>
          <Optionsfelder
            label="Unterschied der Auszahlung"
            options={[
              { value: "naechster_lohn", label: "Mit dem nächsten Lohn verrechnen" },
              { value: "getrennt", label: "Getrennt ausgleichen" },
            ]}
            value={weg}
            onChange={setWeg}
          />
          {unbezahlt.length > 0 && (
            <AltBezahlt
              label={`OpenBuch kennt keine Zahlung: ${unbezahlt.map((o) => `${monatsname(o.year, o.month)}, ${o.name}, ${formatEuro(o.altOffen)}`).join("; ")}`}
              wahl={altStand}
              onWahl={setAltStand}
              fehler={pruefung.error("alt")}
            />
          )}
          {gegenpruefen && (
            <label className="checkbox">
              <input type="checkbox" checked={geprueft} onChange={(e) => setGeprueft(e.target.checked)} />
              Gegen ein Lohnprogramm oder die Steuerberatung gegengeprüft
            </label>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                if (!pruefung.check(["alt"])) return;
                void run(async () => {
                  await lassen({ data: { ids: gewaehlt, grund } });
                  await fertig();
                }, "Vermerkt. Die Monate bleiben, wie sie sind.");
              }}
            >
              So lassen
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {auswahl.length === 1 ? "Monat korrigieren" : `${auswahl.length} Monate korrigieren`}
            </button>
          </div>
        </form>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

function ausgleich(k: Erledigt): { text: string; tone: "ok" | "warn" | "neutral" } {
  if (k.neuPayslipId === null) return { text: "So gelassen", tone: "neutral" };
  if (k.differenz.auszahlung === 0) return { text: "Kein Unterschied in der Auszahlung", tone: "ok" };
  if (!k.gilt) return { text: "Nach dem Storno des Monats hinfällig", tone: "neutral" };
  if (k.verrechnung !== "naechster_lohn") {
    if (!k.zuZahlen) return { text: "Getrennt ausgeglichen", tone: k.zuZahlen === 0 ? "ok" : "neutral" };
    return { text: k.zuZahlen > 0 ? `Noch ${formatEuro(k.zuZahlen)} zu überweisen` : `Noch ${formatEuro(-k.zuZahlen)} zurückzuzahlen`, tone: "warn" };
  }
  const monate = k.verrechnetIn.map(formatMonthLabel).join(", ");
  if (k.offen === 0) return { text: `Verrechnet im ${monate}`, tone: "ok" };
  if (k.ohneLohn) return { text: `Noch ${formatEuro(Math.abs(k.offen))} offen, es kommt kein Lohn mehr`, tone: "warn" };
  return { text: monate ? `Noch ${formatEuro(k.offen)} offen, Teil verrechnet im ${monate}` : "Wird mit dem nächsten Lohn verrechnet", tone: "warn" };
}

function Erledigte({ erledigt }: { erledigt: Erledigt[] }) {
  const router = useRouter();
  const darf = useRecht("lohn");
  const wegAendern = useServerFn(korrekturWegFn);
  const { busy, notice, run } = useAction();
  if (erledigt.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="korrigiert">
      <h2 id="korrigiert" style={{ margin: 0 }}>
        Bisherige Korrekturen
      </h2>
      <NoticeBanner notice={notice} />
      <ul className="lohn-verlauf">
        {erledigt.map((k) => {
          const stand = ausgleich(k);
          const anderer = darf ? k.umstellbarAuf : null;
          const umstellen = (verrechnung: NonNullable<typeof anderer>) =>
            run(async () => {
              await wegAendern({ data: { id: k.id, verrechnung } });
              await router.invalidate({ sync: true });
            }, "Geändert.");
          return (
            <li key={k.id}>
              <div>
                <strong>
                  {k.monat}, {k.name}: {mitVorzeichen(k.differenz.auszahlung)}
                </strong>
                <p className="small muted">
                  {formatDate(k.datum)}, {k.grund}
                </p>
                {k.neuPayslipId && (
                  <p className="small">
                    <NewTabLink href={`/api/lohn/abrechnung/${k.altPayslipId}`}>Alt</NewTabLink> ·{" "}
                    <NewTabLink href={`/api/lohn/abrechnung/${k.neuPayslipId}`}>Neu</NewTabLink>
                  </p>
                )}
              </div>
              <div className="actions">
                <Status tone={stand.tone}>{stand.text}</Status>
                {anderer && k.ohneLohn && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void umstellen(anderer)}>
                    Getrennt ausgleichen
                  </button>
                )}
                {anderer && !k.ohneLohn && (
                  <MoreActionsMenu
                    label={`Weitere Aktionen für ${k.monat}, ${k.name}`}
                    items={[
                      {
                        key: "weg",
                        label: anderer === "getrennt" ? "Getrennt ausgleichen" : "Mit dem nächsten Lohn verrechnen",
                        onSelect: () => void umstellen(anderer),
                      },
                    ]}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function KorrekturenPage() {
  const data = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Korrekturen
          </div>
          <h1>Lohnkorrekturen</h1>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Kommt eine Steuerklasse, ein Beitragssatz oder eine Fehlzeit rückwirkend dazu, stimmt ein abgeschlossener Monat nicht mehr. OpenBuch zeigt den
          Unterschied, bevor du etwas änderst. Fehlt etwas anderes, etwa eine Prämie, öffnest du den Monat unter Lohn und wählst „Korrigieren“.
        </p>
        <NeuZuRechnen offen={data.offen} />
        <Erledigte erledigt={data.erledigt} />
      </div>
    </>
  );
}
