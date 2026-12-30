import type { Befund } from "@haben/dokumente";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Accordion } from "../../components/Accordion.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { firmaImFormular } from "../../routes/_app/belege/-beleg-vorsteuer.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { pruefeAmtlichFn, setOhneVorsteuer } from "../../server/functions/openbuch-belege.ts";
import type { Korrektur } from "./Korrektur.tsx";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

const GRUPPEN: { gruppe: Befund["gruppe"]; titel: string }[] = [
  { gruppe: "lesbar", titel: "Format der Datei" },
  { gruppe: "pflichtangaben", titel: "Pflichtangaben" },
  { gruppe: "rechnung", titel: "Beträge" },
  { gruppe: "codes", titel: "Codes und Schreibweisen" },
  { gruppe: "amtlich", titel: "Amtliche Regeln" },
];
const TON = { fehler: "danger", warnung: "warn", hinweis: "info" } as const;
const WORT = { fehler: ["Fehler", "Fehler"], warnung: ["Warnung", "Warnungen"], hinweis: ["Hinweis", "Hinweise"] } as const;

const anzahl = (befunde: readonly Befund[], stufe: Befund["stufe"]) => befunde.filter((b) => b.stufe === stufe).length;

/** „2 Fehler, 1 Hinweis“ */
export function befundText(befunde: readonly Befund[]): string {
  return (Object.keys(WORT) as Befund["stufe"][])
    .map((stufe) => ({ stufe, n: anzahl(befunde, stufe) }))
    .filter(({ n }) => n > 0)
    .map(({ stufe, n }) => `${n} ${WORT[stufe][n === 1 ? 0 : 1]}`)
    .join(", ");
}

type ERechnung = NonNullable<Detail["openbuch"]["eRechnung"]>;

const EIGENE = "Geprüft nach EN 16931 und XRechnung mit Regeln von OpenBuch.";
const GEPRUEFT: Record<NonNullable<ERechnung["amtlich"]>, string> = {
  offen: `${EIGENE} Die amtlichen laufen noch.`,
  geprueft: "Geprüft nach EN 16931 und XRechnung, auch mit den amtlichen Regeln von CEN und KoSIT.",
  entfaellt: `${EIGENE} Für dieses Format gibt es keine amtlichen.`,
  abgebrochen: `${EIGENE} Die amtlichen ließen sich nicht anwenden.`,
};

/** Die amtlichen Regeln laufen nach dem ersten Öffnen im Hintergrund; ihr Ergebnis kommt dazu, ohne das Formular neu zu laden */
function useAmtlich({ document: { id }, openbuch }: Detail, inhaber: boolean): ERechnung | null {
  const pruefen = useServerFn(pruefeAmtlichFn);
  const [neu, setNeu] = useState<{ id: string; eRechnung: ERechnung } | null>(null);
  const offen = inhaber && openbuch.eRechnung?.amtlich === "offen";
  useEffect(() => {
    if (!offen) return;
    const lauf = { gilt: true };
    pruefen({ data: id }).then(
      (eRechnung) => lauf.gilt && eRechnung && setNeu({ id, eRechnung }),
      () => undefined,
    );
    return () => {
      lauf.gilt = false;
    };
  }, [id, offen, pruefen]);
  return offen && neu?.id === id ? neu.eRechnung : openbuch.eRechnung;
}

/** Ergebnis der Prüfung einer eingegangenen E-Rechnung, was daraus für die Vorsteuer folgt und der Weg zur Korrektur */
export function ERechnungPruefung({ data, inhaber, dirty, korrektur }: { data: Detail; inhaber: boolean; dirty: boolean; korrektur: Korrektur }) {
  const eRechnung = useAmtlich(data, inhaber);
  if (!eRechnung) return null;
  const { befunde, amtlich } = eRechnung;
  const schlimmste = (["fehler", "warnung", "hinweis"] as const).find((stufe) => anzahl(befunde, stufe) > 0);
  // Was der Lieferant ändern müsste; ein bloßer Hinweis ist keine E-Mail wert
  const beanstandet = schlimmste === "fehler" || schlimmste === "warnung";
  return (
    <section className="card e-rechnung-pruefung" aria-labelledby="e-rechnung-pruefung">
      <div className="e-rechnung-kopf">
        <h2 id="e-rechnung-pruefung">Prüfung der E-Rechnung</h2>
        <Status inline tone={schlimmste ? TON[schlimmste] : "ok"}>
          {schlimmste ? befundText(befunde) : "Keine Fehler gefunden"}
        </Status>
      </div>
      <Befunde key={data.document.id} befunde={befunde} />
      <Vorsteuer data={data} inhaber={inhaber} dirty={dirty} />
      <p className="small muted" style={{ margin: 0 }}>
        <span role="status">{amtlich ? GEPRUEFT[amtlich] : EIGENE}</span>{" "}
        <NewTabLink href={`/api/e-rechnung/${data.document.id}?bericht`}>Prüfbericht (PDF)</NewTabLink>
      </p>
      {inhaber && beanstandet && data.cancellation === null && (
        <div className="actions">
          {korrektur.ersetzen && (
            <button type="button" className="btn" onClick={korrektur.ersetzen} disabled={korrektur.busy}>
              Korrigierte Datei hochladen
            </button>
          )}
          <button type="button" className="btn" onClick={korrektur.anfordern} disabled={korrektur.busy}>
            {data.openbuch.anforderungen.length > 0 ? "Korrektur erneut anfordern" : "Korrektur anfordern"}
          </button>
        </div>
      )}
    </section>
  );
}

function Befunde({ befunde }: { befunde: Befund[] }) {
  const gruppen = GRUPPEN.map((g) => ({ ...g, befunde: befunde.filter((b) => b.gruppe === g.gruppe) })).filter((g) => g.befunde.length > 0);
  const [offen, setOffen] = useState<string | null>(() => gruppen.find((g) => anzahl(g.befunde, "fehler") > 0)?.gruppe ?? null);
  if (gruppen.length === 0) return null;
  return (
    <Accordion inKarte>
      {gruppen.map((g) => (
        <EinklappAbschnitt
          key={g.gruppe}
          id={`e-rechnung-${g.gruppe}`}
          titel={g.titel}
          kurz={befundText(g.befunde)}
          offen={offen === g.gruppe}
          // Beim Wechsel meldet sich auch der zugehende Abschnitt; er darf den neuen nicht schließen
          onOffen={(auf) => setOffen((alt) => (auf ? g.gruppe : alt === g.gruppe ? null : alt))}
        >
          <ul className="e-rechnung-befunde">
            {g.befunde.map((b) => (
              <li key={`${b.regel}-${b.feld}-${b.wert}`}>
                <Status inline tone={TON[b.stufe]}>
                  {b.feld}
                </Status>
                <p>
                  <span lang={b.sprache}>{b.text}</span>
                  {b.wert && (
                    <>
                      {" "}
                      Angegeben ist: <span className="mono">{b.wert}</span>
                    </>
                  )}
                </p>
                <p className="small muted">
                  {b.tun} <span className="nowrap">Regel {b.regel}</span>
                </p>
              </li>
            ))}
          </ul>
        </EinklappAbschnitt>
      ))}
    </Accordion>
  );
}

/** Fehlt eine Pflichtangabe, ist der Vorsteuerabzug unsicher: ein Klick lässt ihn weg, ein zweiter holt ihn zurück */
function Vorsteuer({ data, inhaber, dirty }: { data: Detail; inhaber: boolean; dirty: boolean }) {
  const router = useRouter();
  const setzen = useServerFn(setOhneVorsteuer);
  const { busy, notice, run } = useAction();
  const { document: doc } = data;
  const fehlt = data.openbuch.eRechnung?.befunde.some((b) => b.vorsteuer && b.stufe === "fehler") ?? false;
  if (!fehlt || doc.lockedAt || doc.abgelegtAm || doc.reverseCharge || firmaImFormular(data, doc).kleinunternehmer || data.ohneVorsteuerabzug) return null;
  const ohne = doc.vorsteuerAnteil === 0;
  const umschalten = () =>
    void run(async () => {
      await setzen({ data: { id: doc.id, ohne: !ohne } });
      await router.invalidate({ sync: true });
    });
  return (
    <>
      <div className={ohne ? "banner banner-info banner-aktion" : "banner banner-aktion"} role="status">
        <Icon name={ohne ? "info" : "alert"} />
        <span>
          {ohne
            ? "Dieser Beleg wird ohne Vorsteuer gebucht. Mit einer korrigierten Rechnung holst du sie nach."
            : "In der Rechnung fehlt eine Pflichtangabe oder sie stimmt nicht. Damit ist der Vorsteuerabzug unsicher (§ 15 Abs. 1 Satz 1 Nr. 1 UStG)."}
          {inhaber && dirty && " Speichere zuerst deine Änderungen am Beleg."}
        </span>
        {inhaber && (
          <button type="button" className="btn btn-sm" onClick={umschalten} disabled={busy || dirty}>
            {ohne ? "Vorsteuer doch abziehen" : "Ohne Vorsteuer buchen"}
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
    </>
  );
}

const TAGE_BIS_ERINNERUNG = 14;

/** Seit wann auf eine korrigierte Rechnung gewartet wird; nach zwei Wochen als Warnung */
export function KorrekturStand({ data, inhaber, korrektur }: { data: Detail; inhaber: boolean; korrektur: Korrektur }) {
  const [letzte, ...weitere] = data.openbuch.anforderungen;
  if (!letzte || data.cancellation || data.document.abgelegtAm) return null;
  const tage = Math.floor((new Date(data.today).getTime() - letzte.gesendetAt.getTime()) / 86_400_000);
  const ueberfaellig = tage >= TAGE_BIS_ERINNERUNG;
  const weiter = ueberfaellig ? korrektur.anfordern : korrektur.ersetzen;
  return (
    <div className={ueberfaellig ? "banner banner-aktion" : "banner banner-info banner-aktion"} role="status">
      <Icon name={ueberfaellig ? "alert" : "mail"} />
      <span style={{ overflowWrap: "anywhere" }}>
        Korrektur angefordert am {formatDate(letzte.gesendetAt)} bei {letzte.empfaenger}
        {weitere.length > 0 && `, zum ${weitere.length + 1}. Mal`}.{ueberfaellig && ` Seit ${tage} Tagen ist nichts gekommen.`}
      </span>
      {inhaber && weiter && (
        <button type="button" className="btn btn-sm" onClick={weiter} disabled={korrektur.busy}>
          {ueberfaellig ? "Erneut anfordern" : "Korrigierte Datei hochladen"}
        </button>
      )}
    </div>
  );
}
