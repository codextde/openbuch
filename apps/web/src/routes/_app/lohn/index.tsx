import { tabTitel } from "../../../lib/tab-titel.ts";
import { currentYear, currentMonth, beschaeftigungText, formatEuro, isGmbhOderUg, monatsgrenzen } from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { RechtLink } from "../../../openbuch/rechte/use-recht.tsx";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import { Accordion } from "../../../components/Accordion.tsx";
import { formatMonthValue } from "../../../lib/month-picker.ts";
import { AusfallHinweis } from "../../../components/abwesenheiten/AusfallHinweis.tsx";
import { ZuschlagHinweis } from "../../../components/abwesenheiten/ZuschlagHinweis.tsx";
import { ZuschussHinweis } from "../../../components/abwesenheiten/ZuschussHinweis.tsx";
import { AbrechnungKarte } from "../../../components/lohn/AbrechnungKarte.tsx";
import { Bezuege } from "../../../components/lohn/Bezuege.tsx";
import { WagenFahrten } from "../../../components/lohn/WagenFahrten.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { abrechnenFn, getLohn } from "../../../server/functions/lohn.ts";
import { getLohnAbgaben } from "../../../server/functions/lohn-zahlungen.ts";
import { getLohnTransfer } from "../../../server/functions/sepa.ts";
import { LohnBereiche } from "../../../components/lohn/LohnBereiche.tsx";
import { Jahreswechsel, MonatPruefen, WasAnsteht } from "../../../components/lohn/Monatslauf.tsx";
import { LohnbueroHinweis } from "../../../components/lohnbuero/LohnbueroHinweis.tsx";
import { AbgabenZahlungen } from "../../../components/lohn/AbgabenZahlungen.tsx";
import { LohnZahlungen } from "../../../components/lohn/LohnZahlungen.tsx";
import styles from "../../../styles/auswertungen.css?url";
import { Field } from "../../../components/Field.tsx";
import { JahrAuswahl, MonatAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { IM_KALENDERJAHR, naheJahre, zeitraumSchritt } from "../../../lib/jahre.ts";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";

/*
 * Personal › Lohn: Mitarbeiter und die Abrechnung eines Monats. Haben rechnet Lohnsteuer und Sozialversicherung, hält
 * die Abrechnung fest, bucht sie und gibt Entgeltabrechnung und Lohnkonto aus.
 */

export const Route = createFileRoute("/_app/lohn/")({
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))),
    monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
  }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr ?? currentYear(), monat: search.monat ?? currentMonth().month }),
  loader: async ({ deps }) => {
    const data = { year: deps.jahr, month: deps.monat };
    const [lohn, zahlungen, abgaben] = await Promise.all([getLohn({ data }), getLohnTransfer({ data }), getLohnAbgaben({ data })]);
    return { ...lohn, zahlungen, abgaben };
  },
  head: () => ({ meta: [{ title: tabTitel("Lohn") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: LohnPage,
});

type Data = Awaited<ReturnType<typeof getLohn>> & {
  zahlungen: Awaited<ReturnType<typeof getLohnTransfer>>;
  abgaben: Awaited<ReturnType<typeof getLohnAbgaben>>;
};
type Zeile = Data["monat"]["zeilen"][number];

/** Monat im Seitenkopf: Monat und Jahr zur Auswahl, die Pfeile blättern nach Monaten, auch über den Jahreswechsel */
function MonatWahl({ data }: { data: Data }) {
  const navigate = useNavigate();
  const zeitraum = { jahr: data.monat.year, code: data.monat.month };
  const zurueck = zeitraumSchritt(zeitraum, -1, IM_KALENDERJAHR);
  const vor = zeitraumSchritt(zeitraum, 1, IM_KALENDERJAHR);
  const gehe = (jahr: number, monat: number) => navigate({ to: "/lohn", search: { jahr, monat } });
  return (
    <div className="actions">
      <Zeitraumwahl
        label="Monat wählen"
        zurueck={zurueck ? { label: zurueck.label, link: { to: "/lohn", search: { jahr: zurueck.ziel.jahr, monat: zurueck.ziel.code } } } : null}
        vor={vor ? { label: vor.label, link: { to: "/lohn", search: { jahr: vor.ziel.jahr, monat: vor.ziel.code } } } : null}
      >
        <MonatAuswahl monat={data.monat.month} onWahl={(monat) => void gehe(data.monat.year, monat)} />
        <JahrAuswahl jahr={data.monat.year} jahre={naheJahre(data.monat.year)} onWahl={(jahr) => void gehe(jahr, data.monat.month)} />
      </Zeitraumwahl>
    </div>
  );
}

function Abrechnen({ data }: { data: Data }) {
  const router = useRouter();
  const abrechnen = useServerFn(abrechnenFn);
  const { busy, notice, setNotice, run } = useAction();
  const { year, month } = data.monat;
  const [zahltag, setZahltag] = useState(data.monat.zahltag ?? monatsgrenzen(year, month).letzter);
  // Mit Vermerk (extern abgerechnet, ruhend) legt der Lauf nichts an
  const zeilen = data.monat.zeilen.filter((z) => !z.vermerk);
  const offen = zeilen.filter((z) => !z.payslips.some((p) => !p.storno)).length;

  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const r = await abrechnen({ data: { year, month, zahltag } });
      await router.invalidate();
      const fehler = r.fehler.map((f) => `${f.name}: ${f.meldung}`).join(" ");
      setNotice(
        r.fehler.length > 0
          ? { tone: "danger", text: `${r.angelegt} Entwürfe angelegt. Nicht abgerechnet: ${fehler}` }
          : { tone: "ok", text: r.angelegt === 1 ? "Ein Entwurf angelegt." : `${r.angelegt} Entwürfe angelegt.` },
      );
    });
  }

  return (
    <section className="card stack" aria-labelledby="abrechnen-heading">
      <h2 id="abrechnen-heading" style={{ margin: 0 }}>
        {data.monat.name} abrechnen
      </h2>
      {/* Was fehlt, ist eine Warnung mit Symbol, über der Knopfzeile (DESIGN.md, Status und Gesperrte Knöpfe) */}
      {!data.monat.bundesland && (
        <div className="banner" role="note">
          <Icon name="alert" />
          <span>
            In den{" "}
            <Link to="/einstellungen" search={{ bereich: "firma" }}>
              Firmendaten
            </Link>{" "}
            fehlt das Bundesland; davon hängen Kirchensteuer und Pflegeversicherung ab.
          </span>
        </div>
      )}
      <form noValidate className="actions" style={{ alignItems: "end" }} onSubmit={nachPruefung(absenden)} aria-label={`${data.monat.name} abrechnen`}>
        <Field label="Zahltag">{(control) => <DatumFeld {...control} value={zahltag} onChange={(wert) => setZahltag(wert)} required />}</Field>
        <button type="submit" className="btn btn-primary" disabled={busy || data.employees.length === 0}>
          Monat abrechnen
        </button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>
        {offen > 0 ? `${offen} von ${zeilen.length} ohne Abrechnung. ` : ""}
        Legt für jeden Mitarbeiter ohne Abrechnung in diesem Monat einen Entwurf an. Prüfe ihn, sieh dir das PDF an und schreib ihn fest.
      </p>
      <NoticeBanner notice={notice} />
    </section>
  );
}

function MitarbeiterMonat({ zeile, data }: { zeile: Zeile; data: Data }) {
  const headingId = useId();
  const { employee, payslips, vorschau, vermerk } = zeile;
  const { year, month } = data.monat;
  const ausfall = data.ausfall.find((a) => a.employeeId === employee.id)?.offen ?? [];
  const zuschlaege = data.zuschlaege.find((a) => a.employeeId === employee.id)?.offen ?? [];
  const zuschuss = data.zuschuesse.find((z) => z.employeeId === employee.id);
  return (
    <section className="card stack" aria-labelledby={headingId}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <h2 id={headingId} style={{ margin: 0 }}>
          {employee.name}
        </h2>
        <span className="small muted">
          Nr. {employee.personalnummer} · {beschaeftigungText(employee)}
        </span>
      </div>
      {vermerk && (
        <p className="small muted" style={{ margin: 0 }}>
          {vermerk === "extern" ? "Extern abgerechnet, hier entsteht keine Abrechnung." : "Ruht in diesem Monat ohne Lohn."}{" "}
          <Link to="/lohn/mitarbeiter/$id" params={{ id: employee.id }}>
            Vermerk ansehen
          </Link>
        </p>
      )}
      {vorschau && !vorschau.ok && !zuschuss?.betrag && (
        <div className="banner banner-danger" role="note">
          Nicht abrechenbar (
          {vorschau.grund === "nicht-unterstuetzt" ? "nicht unterstützt" : vorschau.grund === "nicht-hinterlegt" ? "nicht hinterlegt" : "ungültig"}):{" "}
          {vorschau.meldung}
        </div>
      )}
      {vorschau?.ok && (
        <p className="small muted" style={{ margin: 0 }}>
          Noch nicht abgerechnet; voraussichtlich {formatEuro(vorschau.brutto)} brutto, {formatEuro(vorschau.netto)} netto
          {/* Mit Dienstwagen geht der Sachbezug nach dem Netto ab (#2293) */}
          {vorschau.auszahlung !== vorschau.netto && `, ${formatEuro(vorschau.auszahlung)} Auszahlung`}.
        </p>
      )}
      {!vermerk && zeile.fahrten && zeile.dienstwagen && (
        <WagenFahrten
          key={`${year}-${month}`}
          person={employee}
          jahr={year}
          monat={month}
          wagen={zeile.dienstwagen}
          stand={zeile.fahrten}
          arbeitszeit={zeile.arbeitszeit}
          gesperrt={payslips.some((p) => p.lockedAt && !p.storno)}
        />
      )}
      {!vermerk && (
        <Bezuege
          person={{
            ...employee,
            eintritt: zeile.eintritt,
            austritt: zeile.austritt,
            nachElstam: zeile.nachElstam,
            gepfaendet: zeile.gepfaendet,
            stundenlohn: zeile.stundenlohn,
            stundensatz: zeile.stundensatz,
            grundlohnsatz: zeile.grundlohnsatz,
          }}
          arten={data.arten}
          bezuege={zeile.bezuege}
          monat={formatMonthValue(year, month)}
          gesperrt={payslips.some((p) => p.lockedAt && !p.storno)}
        />
      )}
      <AusfallHinweis employeeId={employee.id} name={employee.name} jahr={year} monat={month} offen={ausfall} />
      <ZuschlagHinweis employeeId={employee.id} name={employee.name} jahr={year} monat={month} offen={zuschlaege} />
      <ZuschussHinweis offen={zuschuss} name={employee.name} jahr={year} monat={month} ruht={vermerk === "ruhend"} />
      {payslips.map((p, i) => <AbrechnungKarte key={p.id} p={p} nummer={i + 1} name={employee.name} notiz={data.notizen[employee.id] ?? ""} />).reverse()}
    </section>
  );
}

function MitarbeiterTabelle({ employees, jahr }: { employees: Data["employees"]; jahr: number }) {
  return (
    <table className="report-table stack-table">
      <thead>
        <tr>
          <th scope="col">Nr.</th>
          <th scope="col">Name</th>
          <th scope="col">Beschäftigung</th>
          <th scope="col" className="num">
            Monatsgehalt
          </th>
          <th scope="col">Zeitraum</th>
          <th scope="col">Lohnkonto {jahr}</th>
        </tr>
      </thead>
      <tbody>
        {employees.map((e) => (
          <tr key={e.id}>
            <td data-label="Nr.">{e.personalnummer}</td>
            <th scope="row" data-label="Name">
              <Link to="/lohn/mitarbeiter/$id" params={{ id: e.id }}>
                {e.name}
              </Link>
            </th>
            <td data-label="Beschäftigung">{beschaeftigungText(e)}</td>
            <td className="num" data-label="Monatsgehalt">
              {e.stundenlohn === null ? formatEuro(e.monatsgehalt) : `${formatEuro(e.stundenlohn)} je Stunde`}
            </td>
            <td data-label="Zeitraum">{e.austritt ? `${formatDate(e.eintritt)} – ${formatDate(e.austritt)}` : `seit ${formatDate(e.eintritt)}`}</td>
            <td data-label={`Lohnkonto ${jahr}`}>
              <a href={`/api/lohn/lohnkonto/${e.id}/${jahr}/pdf`} aria-label={`Lohnkonto ${jahr} von ${e.name} als PDF`}>
                PDF
              </a>{" "}
              ·{" "}
              <a href={`/api/lohn/lohnkonto/${e.id}/${jahr}/csv`} aria-label={`Lohnkonto ${jahr} von ${e.name} als CSV`}>
                CSV
              </a>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MitarbeiterListe({ data }: { data: Data }) {
  // Einen Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG
  const gesellschaft = isGmbhOderUg(Route.useRouteContext().rechtsform);
  const jahr = data.monat.year;
  const [offen, setOffen] = useState(false);
  const aktive = data.employees.filter((e) => !e.austritt || e.austritt >= data.today);
  const fruehere = data.employees.filter((e) => e.austritt && e.austritt < data.today);
  return (
    <section className="card stack" aria-labelledby="mitarbeiter-heading">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h2 id="mitarbeiter-heading" style={{ margin: 0 }}>
          Mitarbeiter
        </h2>
        <div className="actions">
          <RechtLink to="/lohn/mitarbeiter/neu" className="btn">
            Mitarbeiter anlegen
          </RechtLink>
        </div>
      </div>
      {data.employees.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine Mitarbeiter. Den ersten legst du mit „Mitarbeiter anlegen“ an, danach rechnest du jeden Monat mit „Monat abrechnen“ ab. Haben rechnet{" "}
          {gesellschaft && "Gesellschafter-Geschäftsführer ohne Sozialversicherung, "}Minijobs mit Pauschsteuer und, als Entwurf zum Gegenprüfen, Angestellte
          mit festem Monatsgehalt und Sozialversicherung. Beispiel: eine Aushilfe im Minijob oder eine Angestellte mit 3.000 € brutto im Monat.
        </p>
      ) : (
        <>
          {aktive.length > 0 && <MitarbeiterTabelle employees={aktive} jahr={jahr} />}
          {aktive.length === 0 && (
            <p className="muted" style={{ margin: 0 }}>
              Zurzeit ist niemand beschäftigt.
            </p>
          )}
          {fruehere.length > 0 && (
            <Accordion inKarte>
              <EinklappAbschnitt id="fruehere-mitarbeiter" titel="Frühere Mitarbeiter" kurz={String(fruehere.length)} offen={offen} onOffen={setOffen}>
                <MitarbeiterTabelle employees={fruehere} jahr={jahr} />
              </EinklappAbschnitt>
            </Accordion>
          )}
        </>
      )}
    </section>
  );
}

function LohnPage() {
  const data = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/lohn")}</div>
          <h1>Lohn {data.monat.name}</h1>
        </div>
        <MonatWahl data={data} />
      </div>
      <LohnbueroHinweis />
      <div className="stack" style={{ gap: 24 }}>
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Haben rechnet Lohnsteuer, Solidaritätszuschlag, Kirchensteuer und Sozialversicherung, hält die Abrechnung fest, bucht sie und gibt Entgeltabrechnung
          und Lohnkonto aus. Die <Link to="/lohn/anmeldung">Lohnsteuer-Anmeldung</Link> geht über ELSTER ans Finanzamt. Die Zahlungen ordnest du im{" "}
          <Link to="/bank">Bankabgleich</Link> zu (Lohn/Gehalt, Lohnsteuer, SV-Beiträge). Meldungen an die Sozialversicherung übermittelt Haben nicht.
        </p>
        <LohnBereiche jahr={data.monat.year} monat={data.monat.month} />
        <Jahreswechsel data={data} />
        <Abrechnen data={data} />
        <MonatPruefen key={`pruefen-${data.monat.year}-${data.monat.month}`} data={data} />
        <WasAnsteht data={data} />
        {data.erstattung && (
          <p className="banner banner-info" style={{ margin: 0 }}>
            {data.erstattung.text} <Link to="/lohn/erstattungen">Erstattungen ansehen</Link>
          </p>
        )}
        {data.monat.zeilen.map((z) => (
          <MitarbeiterMonat key={z.employee.id} zeile={z} data={data} />
        ))}
        <LohnZahlungen key={`${data.monat.year}-${data.monat.month}`} name={data.monat.name} data={data.zahlungen} />
        <AbgabenZahlungen
          key={`abgaben-${data.monat.year}-${data.monat.month}`}
          monat={data.monat}
          abgaben={data.abgaben}
          accounts={data.zahlungen.accounts}
          today={data.zahlungen.today}
        />
        <MitarbeiterListe data={data} />
      </div>
    </>
  );
}
