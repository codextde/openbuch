import { formatEuro, type WirtschaftsjahrEinstellung } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { Field } from "../../../components/Field.tsx";
import { DateiKnoepfe, KontenAnsicht, SaldenOptionen } from "../../../components/konten/KontenKopf.tsx";
import { lastDayBefore, zeitraeume } from "../../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { formatDate } from "../../../lib/format.ts";
import { artZuCode, codeZuArt, jahrText, laufendesJahr, zeitraumSchritt } from "../../../lib/jahre.ts";
import { kontenOptionen, PERSONEN_ARTEN, PERSONEN_TITEL, personenAdresse } from "../../../lib/konten-auswahl.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { siehtSeite } from "../../../lib/rollen.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { suchform } from "../../../lib/volltext.ts";
import { getPersonensalden } from "../../../server/functions/ledger.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Saldenliste je Kunde oder Lieferant: was hinter Forderungen und Verbindlichkeiten steht */

const search = z.object({
  jahr: z.optional(z.int()),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
  art: z.optional(z.enum(PERSONEN_ARTEN)),
  ...kontenOptionen,
});
type Suche = z.infer<typeof search>;

export const Route = createFileRoute("/_app/konten/kontakte")({
  validateSearch: search,
  loaderDeps: ({ search: { jahr, zeitraum, art, leer } }) => ({ jahr, zeitraum, art, leer }),
  loader: ({ deps, context }) =>
    getPersonensalden({
      data: {
        year: deps.jahr ?? laufendesJahr(context.wirtschaftsjahrBeginn, context.berichtsTag),
        period: deps.zeitraum ?? "jahr",
        art: deps.art ?? "kunden",
        leer: deps.leer === "ja",
      },
    }),
  head: () => ({ meta: [{ title: tabTitel("Salden je Kontakt") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: PersonenPage,
});

type Daten = Awaited<ReturnType<typeof getPersonensalden>>;

function ZeitraumImKopf({
  jahr,
  zeitraum,
  jahre,
  wj,
  suche,
}: {
  jahr: number;
  zeitraum: string;
  jahre: number[];
  wj: WirtschaftsjahrEinstellung;
  suche: Suche;
}) {
  const navigate = useNavigate();
  const jetzt = { jahr, code: artZuCode(zeitraum) };
  const schritte = [zeitraumSchritt(jetzt, -1, wj), zeitraumSchritt(jetzt, 1, wj)].map((s) =>
    s ? { label: s.label, link: { to: "/konten/kontakte" as const, search: { ...suche, jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } } } : null,
  );
  const gehe = (ziel: Pick<Suche, "jahr" | "zeitraum">) => void navigate({ to: "/konten/kontakte", search: { ...suche, ...ziel } });
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={schritte[0]!} vor={schritte[1]!}>
      <ZeitraumAuswahl label="Zeitraum" wert={zeitraum} optionen={zeitraeume(jahr, wj.beginnMonat)} onWahl={(z) => gehe({ jahr, zeitraum: z })} />
      <JahrAuswahl jahr={jahr} jahre={jahre} wj={wj} onWahl={(j) => gehe({ jahr: j, zeitraum })} />
    </Zeitraumwahl>
  );
}

function PersonenPage() {
  const daten = Route.useLoaderData();
  const { user, wirtschaftsjahr } = Route.useRouteContext();
  const suche = Route.useSearch();
  const { art, year, zeilen } = daten;
  const zeitraum = suche.zeitraum ?? "jahr";
  const [text, setText] = useState("");
  const nadel = suchform(text.trim());
  const gezeigt = zeilen.filter((z) => !nadel || suchform(z.name).includes(nadel) || z.konto.startsWith(text.trim()) || z.nummer.startsWith(text.trim()));
  const jahre = [...new Set([year, ...daten.years])].sort((a, b) => b - a);
  const saldo = zeilen.reduce((s, z) => s + z.saldo, 0);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/konten", user.role === "inhaber")}</div>
          <h1>
            {PERSONEN_TITEL[art]} {jahrText(year, wirtschaftsjahr)}
          </h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf jahr={year} zeitraum={zeitraum} jahre={jahre} wj={wirtschaftsjahr} suche={suche} />
          <DateiKnoepfe adresse={(format) => personenAdresse(format, year, zeitraum, art, suche.leer)} />
        </div>
      </div>
      <KontenAnsicht jahr={suche.jahr} zeitraum={suche.zeitraum} art={art} />
      <section className="card" aria-label={`Salden je ${art === "kunden" ? "Kunde" : "Lieferant"}`}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
          <p className="small muted" style={{ margin: 0, maxWidth: 640 }}>
            {formatDate(daten.from)} bis {formatDate(lastDayBefore(daten.to))}. Zusammen {formatEuro(Math.abs(saldo))} auf{" "}
            {art === "kunden" ? "Forderungen" : "Verbindlichkeiten"} ({daten.sammelkonto}). Die Eröffnung zählt alle früheren Jahre.
          </p>
          <Field label={art === "kunden" ? "Kunde suchen" : "Lieferant suchen"} style={{ minWidth: 240 }}>
            {(control) => <input {...control} value={text} onChange={(e) => setText(e.target.value)} placeholder="Nummer oder Name" />}
          </Field>
        </div>
        <SaldenOptionen
          leer={suche.leer}
          kumuliert={suche.kumuliert}
          ganzesJahr={zeitraum === "jahr"}
          leerText={art === "kunden" ? "Kunden ohne Buchungen" : "Lieferanten ohne Buchungen"}
        />
        {gezeigt.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {zeilen.length > 0 ? "Niemand passt zur Suche." : `Bis hierhin gibt es keine Buchungen mit ${art === "kunden" ? "Kunden" : "Lieferanten"}.`}
          </p>
        ) : (
          <Tabelle daten={{ ...daten, zeilen: gezeigt }} kumuliert={suche.kumuliert === "ja" && zeitraum !== "jahr"} zeitraum={zeitraum} rolle={user.role} />
        )}
      </section>
    </>
  );
}

/** Aus Sicht der Firma: Guthaben beim Kunden, Schuld beim Lieferanten; das Gegenteil trägt ein Minus */
const alsSaldo = (art: Daten["art"], saldo: number) => formatEuro(art === "kunden" ? saldo : 0 - saldo);

function Tabelle({ daten: { art, zeilen, year }, kumuliert, zeitraum, rolle }: { daten: Daten; kumuliert: boolean; zeitraum: string; rolle: string }) {
  const summe = (feld: "eroeffnung" | "soll" | "haben" | "sollJahr" | "habenJahr" | "saldo") => zeilen.reduce((s, z) => s + z[feld], 0);
  const spalten = [
    { titel: "Soll", feld: "soll" },
    { titel: "Haben", feld: "haben" },
    ...(kumuliert
      ? [
          { titel: "Soll kumuliert", feld: "sollJahr" },
          { titel: "Haben kumuliert", feld: "habenJahr" },
        ]
      : []),
  ] as { titel: string; feld: "soll" | "haben" | "sollJahr" | "habenJahr" }[];
  return (
    <table className="report-table sticky-head stack-table">
      <thead>
        <tr>
          <th scope="col">Konto</th>
          <th scope="col">Name</th>
          <th scope="col" className="num">
            Eröffnung
          </th>
          {spalten.map((s) => (
            <th key={s.feld} scope="col" className="num">
              {s.titel}
            </th>
          ))}
          <th scope="col" className="num">
            Saldo
          </th>
          <th scope="col" className="num">
            Heute offen
          </th>
        </tr>
      </thead>
      <tbody>
        {zeilen.map((z) => (
          <tr key={z.contactId ?? `konto-${z.konto}-${z.name}`}>
            <td className="mono" data-label="Konto">
              {z.konto || (z.nummer && <span className="muted">{z.nummer}</span>)}
            </td>
            <td data-label="Name">
              {z.contactId && siehtSeite(rolle, `/kontakte/${z.contactId}/konto`) ? (
                <Link to="/kontakte/$id/konto" params={{ id: z.contactId }} search={{ jahr: year, zeitraum, seite: art === "kunden" ? "kunde" : "lieferant" }}>
                  {z.name}
                </Link>
              ) : (
                z.name
              )}
            </td>
            <td className="num" data-label="Eröffnung">
              {z.eroeffnung ? alsSaldo(art, z.eroeffnung) : ""}
            </td>
            {spalten.map((s) => (
              <td key={s.feld} className="num" data-label={s.titel}>
                {z[s.feld] ? formatEuro(z[s.feld]) : ""}
              </td>
            ))}
            <td className="num" data-label="Saldo" style={{ fontWeight: 500 }}>
              {alsSaldo(art, z.saldo)}
            </td>
            <td className="num" data-label="Heute offen">
              {z.posten > 0 ? (
                <Link to="/auswertungen/offene-posten" search={{ art: art === "kunden" ? undefined : art, suche: z.name.slice(0, 100) }}>
                  {z.posten} Posten
                </Link>
              ) : (
                ""
              )}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={2}>
            Summe
          </th>
          <td className="num" data-label="Eröffnung">
            {alsSaldo(art, summe("eroeffnung"))}
          </td>
          {spalten.map((s) => (
            <td key={s.feld} className="num" data-label={s.titel}>
              {formatEuro(summe(s.feld))}
            </td>
          ))}
          <td className="num" data-label="Saldo">
            {alsSaldo(art, summe("saldo"))}
          </td>
          <td />
        </tr>
      </tfoot>
    </table>
  );
}
