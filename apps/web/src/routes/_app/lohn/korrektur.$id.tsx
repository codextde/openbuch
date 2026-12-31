import { amountError, formatDecimal, formatEuro, monatsname, parseEuro } from "@haben/core";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { AddButton } from "../../../components/AddButton.tsx";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { Field } from "../../../components/Field.tsx";
import { bezugText, type Lohnart } from "../../../components/lohn/bezug.ts";
import { betragZeilen } from "../../../components/lohn/AbrechnungKarte.tsx";
import { ALT_UNGEKLAERT, AltBezahlt, altBezahlt, type AltStand } from "../../../components/lohn-steuer/AltBezahlt.tsx";
import { AUSGLEICH_UNBESTAETIGT, AusgleichBestaetigung } from "../../../components/lohn-steuer/AusgleichBestaetigung.tsx";
import { KorrekturBezug, type NeuerBezug } from "../../../components/lohn-steuer/KorrekturBezug.tsx";
import { vergleich } from "../../../components/lohn-steuer/vergleich.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { EntgeltFrage } from "../../../components/lohn-steuer/EntgeltFrage.tsx";
import { Optionsfelder } from "../../../components/Optionsfelder.tsx";
import { ScrollTable } from "../../../components/ScrollTable.tsx";
import { formatMonthLabel, formatMonthValue } from "../../../lib/month-picker.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { getKorrektur, korrekturVorschauFn, korrigierenFn } from "../../../server/functions/lohn-korrektur.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Korrektur: alt, neu und Unterschied eines festgeschriebenen Monats, bevor etwas storniert ist (docs/lohn-korrektur.md) */

export const Route = createFileRoute("/_app/lohn/korrektur/$id")({
  loader: ({ params }) => getKorrektur({ data: params.id }),
  head: () => ({ meta: [{ title: tabTitel("Abrechnung korrigieren") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KorrekturPage,
});

type Data = Awaited<ReturnType<typeof getKorrektur>>;
type Vorschau = Data["vorschau"];
type Weg = "naechster_lohn" | "getrennt";

const mitVorzeichen = (n: number) => `${n > 0 ? "+" : ""}${formatEuro(n)}`;

function Vergleich({ vorschau }: { vorschau: Vorschau & { neu: NonNullable<Vorschau["neu"]> } }) {
  return (
    <ScrollTable className="report-table" aria-label="Alt, neu und Unterschied">
      <thead>
        <tr>
          <th scope="col">Zeile</th>
          <th scope="col" className="num">
            Alt
          </th>
          <th scope="col" className="num">
            Neu
          </th>
          <th scope="col" className="num">
            Unterschied
          </th>
        </tr>
      </thead>
      <tbody>
        {vergleich(betragZeilen(vorschau.alt), betragZeilen(vorschau.neu)).map((z) => (
          <tr key={z.key} style={z.label === "Auszahlung" ? { fontWeight: 600 } : undefined}>
            <th scope="row">{z.label}</th>
            <td className="num">{z.alt === null ? "–" : formatEuro(z.alt)}</td>
            <td className="num">{z.neu === null ? "–" : formatEuro(z.neu)}</td>
            <td className="num">{z.differenz === 0 ? "" : mitVorzeichen(z.differenz)}</td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}

interface Aenderungen {
  entgelt?: number | null;
  entfernen: string[];
  neu: NeuerBezug[];
  jahresausgleich?: boolean;
}

function Monatsangaben(props: { data: Data; aenderungen: Aenderungen; busy: boolean; onAendern: (a: Aenderungen) => void }) {
  const { data, aenderungen, busy, onAendern } = props;
  const { alt } = data.vorschau;
  const { lohn } = alt.mitarbeiter;
  const [dialog, setDialog] = useState(false);
  const [entgelt, setEntgelt] = useState("");
  const betrag = entgelt.trim() ? parseEuro(entgelt) : null;
  const pruefung = useSubmitCheck({ entgelt: entgelt.trim() && !(betrag && betrag > 0) ? amountError("das Entgelt") : null });
  const saetze = { stundensatz: null, grundlohnsatz: null, stundenlohn: lohn.stundenlohn ?? null, gepfaendet: data.gepfaendet };
  const artVon = (key: string): Lohnart | undefined => data.arten.find((a) => a.key === key);
  const zeile = (b: NeuerBezug) => bezugText({ ...b, id: "", von: "", bis: null, intervall: "einmal" }, artVon(b.lohnart), saetze);
  function entgeltAnwenden(event: FormEvent) {
    event.preventDefault();
    if (pruefung.check()) onAendern({ ...aenderungen, entgelt: betrag });
  }
  return (
    <section className="card stack" aria-labelledby="korrektur-angaben">
      <h2 id="korrektur-angaben" style={{ margin: 0 }}>
        Was in diesem Monat anders war
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Geänderte Stammdaten sind unten schon eingerechnet; du änderst sie{" "}
        <Link to="/lohn/mitarbeiter/$id" params={{ id: alt.employeeId }}>
          bei der Person
        </Link>{" "}
        mit dem Monat, ab dem sie gelten. Hier trägst du nach, was nur diesen Monat betrifft.
      </p>
      <EntgeltFrage bisher={data.vorschau.entgeltUnklar} entgelt={aenderungen.entgelt} onEntgelt={(wahl) => onAendern({ ...aenderungen, entgelt: wahl })} />
      <ul className="lohn-verlauf">
        {data.bezuege.map((b) => {
          const weg = aenderungen.entfernen.includes(b.id);
          const name = b.bezeichnung || artVon(b.lohnart)?.name || "Unbekannte Lohnart";
          const entfernen = weg ? aenderungen.entfernen.filter((id) => id !== b.id) : [...aenderungen.entfernen, b.id];
          return (
            <li key={b.id}>
              <div>
                <strong>{weg ? <s>{name}</s> : name}</strong>
                <p className="small muted">{weg ? "zählt in diesem Monat nicht mehr" : bezugText(b, artVon(b.lohnart), saetze)}</p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onAendern({ ...aenderungen, entfernen })}>
                {weg ? "Behalten" : "Entfernen"}
                <span className="visually-hidden">: {name}</span>
              </button>
            </li>
          );
        })}
        {aenderungen.neu.map((b, i) => {
          const name = b.bezeichnung || artVon(b.lohnart)?.name || "";
          return (
            <li key={`neu-${i}-${b.lohnart}`}>
              <div>
                <strong>{name}</strong>
                <p className="small muted">nachgetragen: {zeile(b)}</p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => onAendern({ ...aenderungen, neu: aenderungen.neu.filter((_, j) => j !== i) })}
              >
                Entfernen<span className="visually-hidden">: {name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <AddButton flush onClick={() => setDialog(true)}>
        Bezug oder Abzug nachtragen
      </AddButton>
      {lohn.stundenlohn === undefined && (
        <form ref={pruefung.form} noValidate className="actions" style={{ alignItems: "end" }} onSubmit={entgeltAnwenden} aria-label="Entgelt ändern">
          <Field label="Anderes Entgelt nur für diesen Monat" error={pruefung.error("entgelt")}>
            {(control) => (
              <input
                {...control}
                value={entgelt}
                onChange={(e) => setEntgelt(e.target.value)}
                inputMode="decimal"
                placeholder={formatDecimal(lohn.monatsgehalt)}
              />
            )}
          </Field>
          <button type="submit" className="btn" disabled={busy}>
            Neu rechnen
          </button>
        </form>
      )}
      {data.vorschau.ausgleich !== null && (
        <Field label="Lohnsteuer-Jahresausgleich" hint="Prüf die Entscheidung, wenn sich an Steuermerkmalen oder Abwesenheiten des Jahres etwas geändert hat">
          {(control) => (
            <select
              {...control}
              value={(aenderungen.jahresausgleich ?? data.vorschau.ausgleich) ? "ja" : "nein"}
              disabled={busy}
              onChange={(e) => onAendern({ ...aenderungen, jahresausgleich: e.target.value === "ja" })}
            >
              <option value="ja">Mit diesem Dezember erstatten</option>
              <option value="nein">Nicht durchführen</option>
            </select>
          )}
        </Field>
      )}
      {dialog && (
        <KorrekturBezug
          arten={data.arten}
          person={saetze}
          monat={formatMonthValue(alt.year, alt.month)}
          onNeu={(b) => onAendern({ ...aenderungen, neu: [...aenderungen.neu, b] })}
          onClose={() => setDialog(false)}
        />
      )}
    </section>
  );
}

function Uebernehmen({ vorschau, aenderungen }: { vorschau: Vorschau; aenderungen: Aenderungen }) {
  const navigate = useNavigate();
  const router = useRouter();
  const korrigieren = useServerFn(korrigierenFn);
  const { busy, notice, run } = useAction();
  const { alt, verrechnenAb, altOffen } = vorschau;
  const auszahlung = vorschau.differenz?.auszahlung ?? 0;
  const [grund, setGrund] = useState("");
  const [weg, setWeg] = useState<Weg>(verrechnenAb ? "naechster_lohn" : "getrennt");
  const [geprueft, setGeprueft] = useState(false);
  const [bestaetigt, setBestaetigt] = useState(false);
  const mitAusgleich = aenderungen.jahresausgleich === true;
  const [fragen, setFragen] = useState(false);
  const [altStand, setAltStand] = useState<AltStand>(null);
  const nachgefragt = auszahlung !== 0 && altOffen > 0;
  const pruefung = useSubmitCheck({
    grund: grund.trim() ? null : "Nenn den Grund, etwa „Prämie vergessen“.",
    geprueft: vorschau.gegenpruefen && !geprueft ? "Vergleiche die neuen Beträge erst mit einem Lohnprogramm oder der Steuerberatung." : null,
    alt: nachgefragt && altStand === null ? ALT_UNGEKLAERT : null,
    bestaetigt: mitAusgleich && !bestaetigt ? AUSGLEICH_UNBESTAETIGT : null,
  });
  const naechster = verrechnenAb ? formatMonthLabel(verrechnenAb.slice(0, 7)) : "";
  const wege: { value: Weg; label: string; gesperrt?: string }[] = [
    {
      value: "naechster_lohn",
      label: naechster ? `Mit dem Lohn für ${naechster} verrechnen` : "Mit dem nächsten Lohn verrechnen",
      ...(verrechnenAb ? {} : { gesperrt: "Nach dem Austritt gibt es keinen nächsten Lohn." }),
    },
    { value: "getrennt", label: auszahlung < 0 ? "Getrennt zurückzahlen lassen" : "Getrennt überweisen" },
  ];
  const bleibt = nachgefragt && altStand === "offen";
  const imAltenMonat = (betrag: number) => `${formatEuro(betrag)} stehen dann im alten Monat unter „Löhne überweisen“ und unter „Überweisungen“.`;
  const erklaerung: Record<Weg, string> = {
    naechster_lohn: `Dort steht eine eigene Zeile „Korrektur aus ${monatsname(alt.year, alt.month)}“.${auszahlung < 0 ? " Reicht der Lohn nicht, folgt der Rest im Monat danach." : ""}${bleibt ? ` Zu überweisen bleiben für den alten Monat ${formatEuro(altOffen)}.` : ""}`,
    getrennt: bleibt
      ? imAltenMonat(Math.max(altOffen + auszahlung, 0))
      : auszahlung < 0
        ? "Du klärst die Rückzahlung mit der Person; sie steht bis zum Zahlungseingang auf dem Konto für Lohn und Gehalt."
        : imAltenMonat(auszahlung),
  };
  const fehler = pruefung.error("geprueft");
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (pruefung.check()) setFragen(true);
  }
  return (
    <section className="card stack" aria-labelledby="korrektur-uebernehmen">
      <h2 id="korrektur-uebernehmen" style={{ margin: 0 }}>
        Übernehmen
      </h2>
      <form ref={pruefung.form} noValidate className="stack" onSubmit={absenden}>
        <Field label="Grund der Korrektur" error={pruefung.error("grund")}>
          {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={500} autoComplete="off" />}
        </Field>
        {auszahlung !== 0 && (
          <>
            <Optionsfelder
              label={`Unterschied der Auszahlung: ${mitVorzeichen(auszahlung)}`}
              options={wege}
              value={weg}
              onChange={setWeg}
              describedBy="weg-erklaerung"
            />
            <p id="weg-erklaerung" className="small muted" style={{ margin: 0 }}>
              {erklaerung[weg]}
            </p>
            {nachgefragt && (
              <AltBezahlt
                label={`OpenBuch kennt für den alten Monat keine Zahlung über ${formatEuro(altOffen)}`}
                wahl={altStand}
                onWahl={setAltStand}
                fehler={pruefung.error("alt")}
              />
            )}
          </>
        )}
        {mitAusgleich && <AusgleichBestaetigung bestaetigt={bestaetigt} onChange={setBestaetigt} fehler={pruefung.error("bestaetigt")} />}
        {vorschau.gegenpruefen && (
          <div className="stack" style={{ gap: 4 }}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={geprueft}
                aria-invalid={fehler ? true : undefined}
                aria-describedby={fehler ? "geprueft-fehler" : undefined}
                onChange={(e) => setGeprueft(e.target.checked)}
              />
              Gegen ein Lohnprogramm oder die Steuerberatung gegengeprüft
            </label>
            {fehler && (
              <p id="geprueft-fehler" className="field-error" style={{ margin: 0 }}>
                {fehler}
              </p>
            )}
          </div>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Korrektur festschreiben
          </button>
        </div>
      </form>
      <ConfirmDialog
        open={fragen}
        title={`${monatsname(alt.year, alt.month)} korrigieren?`}
        facts={[
          { label: "Person", value: `${alt.mitarbeiter.vorname} ${alt.mitarbeiter.nachname}` },
          { label: "Auszahlung alt", value: formatEuro(alt.auszahlung) },
          { label: "Auszahlung neu", value: formatEuro(vorschau.neu?.auszahlung ?? 0), strong: true },
        ]}
        confirmLabel="Korrektur festschreiben"
        onConfirm={() =>
          void run(async () => {
            await korrigieren({
              data: {
                id: alt.id,
                ...aenderungen,
                grund,
                verrechnung: auszahlung === 0 ? "getrennt" : weg,
                gegengeprueft: geprueft,
                ausgleichBestaetigt: bestaetigt,
                ...altBezahlt(nachgefragt, altStand),
              },
            });
            await router.invalidate({ sync: true });
            await navigate({ to: "/lohn/korrekturen" });
          })
        }
        onClose={() => setFragen(false)}
      >
        <p>OpenBuch storniert die alte Abrechnung, schreibt die neue fest und bucht beides. Rückgängig geht das nur mit einer weiteren Korrektur.</p>
      </ConfirmDialog>
    </section>
  );
}

function KorrekturPage() {
  const data = Route.useLoaderData();
  const rechnen = useServerFn(korrekturVorschauFn);
  const { busy, notice, run } = useAction();
  const [vorschau, setVorschau] = useState<Vorschau>(data.vorschau);
  const [aenderungen, setAenderungen] = useState<Aenderungen>({ entfernen: [], neu: [] });
  const { alt, neu, fehler, folgen, geaendert } = vorschau;
  const name = `${alt.mitarbeiter.vorname} ${alt.mitarbeiter.nachname}`;
  const aendern = (a: Aenderungen) =>
    void run(async () => {
      setVorschau(await rechnen({ data: { id: alt.id, ...a } }));
      setAenderungen(a);
    });
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/korrekturen">Korrekturen</Link>
          </div>
          <h1>
            {monatsname(alt.year, alt.month)} korrigieren: {name}
          </h1>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Die alte Abrechnung bleibt, wie sie ist. Erst mit „Korrektur festschreiben“ storniert OpenBuch sie und legt die neue daneben. Lohnsteuer und Beiträge
          gehören in den alten Monat.
        </p>
        <Monatsangaben data={data} aenderungen={aenderungen} busy={busy} onAendern={aendern} />
        <NoticeBanner notice={notice} />
        <section className="card stack" aria-labelledby="korrektur-unterschied">
          <h2 id="korrektur-unterschied" style={{ margin: 0 }}>
            Alt und neu
          </h2>
          {fehler && (
            <div className="banner banner-danger" role="alert">
              {fehler}
            </div>
          )}
          {neu && <Vergleich vorschau={{ ...vorschau, neu }} />}
          {neu && !geaendert && !fehler && (
            <p className="muted" style={{ margin: 0 }}>
              Es kommt dasselbe heraus wie bisher.
            </p>
          )}
        </section>
        {geaendert && folgen.length > 0 && (
          <section className="card stack" aria-labelledby="korrektur-folgen">
            <h2 id="korrektur-folgen" style={{ margin: 0 }}>
              Was sich dadurch ändert
            </h2>
            <ul className="lohn-verlauf">
              {folgen.map((f) => (
                <li key={f.titel}>
                  <div>
                    <strong>{f.titel}</strong>
                    <p className="small muted">
                      {f.text} {f.link && <Link to={f.link}>Öffnen</Link>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {geaendert && !fehler && <Uebernehmen vorschau={vorschau} aenderungen={aenderungen} />}
      </div>
    </>
  );
}
