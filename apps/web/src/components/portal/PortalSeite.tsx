import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react";
import { type PortalAnsicht, type PortalDatei, portalPfad } from "../../lib/kundenportal.ts";
import type { PortalFehler } from "../../lib/portal-senden.ts";
import { tabspeicher } from "../../openbuch/speicher.ts";
import { type PortalFormat, portalFormat, type PortalTexte, portalTexte } from "../../lib/portal-texte.ts";
import { NewTabLink } from "../NewTabLink.tsx";
import { Status, type StatusTone } from "../Status.tsx";
import { AblehnenForm } from "./AblehnenForm.tsx";
import { AnnahmeForm } from "./AnnahmeForm.tsx";
import { PortalFuss } from "./PortalFuss.tsx";
import { WiderrufForm } from "./WiderrufForm.tsx";
import { ZahlungKarte } from "./ZahlungKarte.tsx";

const TON: Partial<Record<NonNullable<PortalAnsicht["beleg"]["status"]>, StatusTone>> = {
  offen: "info",
  teilbezahlt: "info",
  ueberfaellig: "danger",
  unterwegs: "info",
  bezahlt: "ok",
  angenommen: "ok",
};

type Teil = { ansicht: PortalAnsicht; token: string; t: PortalTexte; format: PortalFormat };

function Kopf({ ansicht: { beleg, anbieter }, token, t, format }: Teil) {
  return (
    <header className="portal-kopf">
      {anbieter.logo ? <img src={portalPfad(token, "datei/logo")} alt={anbieter.name} /> : <p className="portal-marke">{anbieter.name}</p>}
      <div className="portal-titel">
        <h1>
          {beleg.titel} {beleg.nummer}
        </h1>
        {beleg.status && <Status tone={TON[beleg.status] ?? "neutral"}>{t.status[beleg.status]}</Status>}
      </div>
      <p className="muted">
        {t.vom(format.tag(beleg.datum))}
        {beleg.kunde && ` · ${t.fuer(beleg.kunde)}`}
      </p>
    </header>
  );
}

/** Beträge und Frist; bei einer offenen Rechnung steht oben, was noch zu zahlen ist */
function Betraege({ ansicht: { beleg }, t, format }: Omit<Teil, "token">) {
  const { geld, tag, prozent } = format;
  const hatFrist = beleg.frist !== null && (beleg.art === "angebot" ? beleg.status === "offen" || beleg.status === "abgelaufen" : beleg.offen !== null);
  if (beleg.betrag === null && !hatFrist) return null;
  return (
    <section className="card">
      <dl className="facts">
        {beleg.offen !== null && (
          <>
            <dt className="portal-offen">{t.offen}</dt>
            <dd className="portal-offen amount">{geld(beleg.offen, beleg.waehrung)}</dd>
          </>
        )}
        {hatFrist && (
          <>
            <dt>{beleg.art === "angebot" ? t.frist.angebot : t.frist.sonst}</dt>
            <dd>{tag(beleg.frist!)}</dd>
          </>
        )}
        {beleg.skonto.map((s) => (
          <Zeile key={s.bis} label={t.skonto(prozent(s.satz))}>
            {t.skontoBis(geld(s.betrag, beleg.waehrung), tag(s.bis))}
          </Zeile>
        ))}
        {beleg.einbehalt && <Zeile label={t.einbehalt}>{t.einbehaltAm(geld(beleg.einbehalt.betrag, beleg.waehrung), tag(beleg.einbehalt.faellig))}</Zeile>}
        {beleg.betrag !== null && beleg.betrag !== beleg.offen && (
          <Zeile label={t.betrag}>
            <span className="amount">{geld(beleg.betrag, beleg.waehrung)}</span>
          </Zeile>
        )}
      </dl>
    </section>
  );
}

const Zeile = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </>
);

const dateigroesse = (bytes: number, sprache: string) =>
  new Intl.NumberFormat(
    sprache,
    bytes < 1_000_000 ? { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 } : { style: "unit", unit: "megabyte", maximumFractionDigits: 1 },
  ).format(bytes < 1_000_000 ? Math.max(bytes / 1000, 1) : bytes / 1_000_000);

function Dateien({ ansicht: { beleg, dateien }, token, t }: Omit<Teil, "format">) {
  const pfad = (d: PortalDatei) => portalPfad(token, `datei/${d.key}`);
  // Eine Rechnung, die nur als XML vorliegt, hat kein PDF
  const pdf = dateien.find((d) => d.key === "pdf");
  const weitere = dateien.filter((d) => d !== pdf);
  return (
    <section className="card" aria-labelledby="dateien">
      <h2 id="dateien">{t.dateien}</h2>
      {pdf && (
        <div className="actions">
          <NewTabLink className="btn" href={pfad(pdf)}>
            {t.pdfOeffnen}
          </NewTabLink>
          <a className="btn" href={`${pfad(pdf)}?download`} download>
            {t.laden}
          </a>
        </div>
      )}
      {weitere.length > 0 && (
        <ul className="portal-dateien">
          {weitere.map((d) => (
            <li key={d.key}>
              <a href={`${pfad(d)}?download`} download>
                {d.name}
              </a>
              {d.size !== null && <span className="small muted">{dateigroesse(d.size, beleg.sprache)}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const nieAendern = () => () => {};

/** Vorschau am großen Bildschirm; am Handy und ohne PDF-Anzeige im Browser reicht der Knopf */
function Vorschau({ src, titel }: { src: string; titel: string }) {
  const zeigen = useSyncExternalStore(
    nieAendern,
    () => navigator.pdfViewerEnabled !== false && matchMedia("(min-width: 900px)").matches,
    () => false,
  );
  return zeigen ? <iframe className="pdf-frame portal-vorschau" src={`${src}#view=Fit&navpanes=0`} title={titel} /> : null;
}

type Meldung = "angenommen" | "angenommen-fehler" | "widerruf" | "widerruf-fehler";
const MERKER = "openbuch-portal-meldung";

/** Nach Annahme und Widerruf lädt die Seite neu; ob die E-Mail hinausging, merkt sich bis dahin der Tab */
function useMeldung() {
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  useEffect(() => {
    setMeldung(tabspeicher.lies(MERKER) as Meldung | null);
    tabspeicher.vergiss(MERKER);
  }, []);
  const neuLaden = (art: "angenommen" | "widerruf", mail: string) => {
    tabspeicher.merke(MERKER, mail === "gesendet" ? art : `${art}-fehler`);
    location.reload();
  };
  return { meldung, neuLaden };
}

const MELDUNG: Record<Meldung, { text: (t: PortalTexte) => string; ton: "ok" | "warn" }> = {
  angenommen: { text: (t) => t.mailGesendet, ton: "ok" },
  "angenommen-fehler": { text: (t) => t.mailFehlt, ton: "warn" },
  widerruf: { text: (t) => t.widerrufMail, ton: "ok" },
  "widerruf-fehler": { text: (t) => t.widerrufMailFehlt, ton: "warn" },
};

function Angebot({ ansicht, token, t, format }: Teil) {
  const { beleg, angebot } = ansicht;
  const [fehler, setFehler] = useState<PortalFehler | null>(null);
  const { meldung, neuLaden } = useMeldung();
  if (!angebot) return null;
  const { antwort } = angebot;
  const annehmbar = angebot.annehmbar.privat || angebot.annehmbar.unternehmen;
  const kann = angebot.kundenart ? angebot.annehmbar[angebot.kundenart] : annehmbar;
  const hinweis =
    beleg.status === "abgelaufen" ? t.abgelaufenAngebot : beleg.status === "ersetzt" ? t.ersetztAngebot : angebot.ablehnbar && !kann ? t.nichtOnline : null;
  return (
    <>
      {meldung && (
        <p className={`banner banner-${MELDUNG[meldung].ton}`} role="status">
          {MELDUNG[meldung].text(t)}
        </p>
      )}
      {fehler && (
        <p className="banner banner-danger" role="alert">
          <span>{fehler === "abgelaufen" ? t.abgelaufenText : t.fehler[fehler]}</span>
          {(fehler === "veraltet" || fehler === "zugang") && (
            <button type="button" className="link-button" onClick={() => location.reload()}>
              {t.neuLaden}
            </button>
          )}
        </p>
      )}
      {hinweis && <p className="banner banner-info">{hinweis}</p>}
      {antwort && (
        <section className="card">
          <p>{antwort.art === "angenommen" ? t.angenommenVon(antwort.name, format.zeitpunkt(antwort.am)) : t.abgelehntAm(format.zeitpunkt(antwort.am))}</p>
          {angebot.widerrufen.map((w) => (
            <p key={String(w.am)}>{t.widerrufenAm(format.zeitpunkt(w.am), w.umfang)}</p>
          ))}
          {antwort.pdf && (
            <div className="actions">
              <a className="btn" href={`${portalPfad(token, "datei/annahme")}?download`} download>
                {t.bestaetigung}
              </a>
            </div>
          )}
        </section>
      )}
      {kann && (
        <AnnahmeForm
          token={token}
          angebot={angebot}
          waehrung={beleg.waehrung}
          t={t}
          format={format}
          onFertig={(mail) => neuLaden("angenommen", mail)}
          onFehler={setFehler}
        />
      )}
      {angebot.ablehnbar && <AblehnenForm token={token} t={t} onFertig={() => location.reload()} onFehler={setFehler} />}
      {angebot.widerrufbar && (
        <WiderrufForm token={token} vertrag={`${beleg.titel} ${beleg.nummer}`} t={t} onFertig={(mail) => neuLaden("widerruf", mail)} onFehler={setFehler} />
      )}
    </>
  );
}

/** Der Beleg für den Kunden, in der Sprache des Belegs und der Farbe der Marke */
export function PortalBelegSeite({ ansicht, token }: { ansicht: PortalAnsicht; token: string }) {
  const { beleg, anbieter, dateien } = ansicht;
  const t = portalTexte(beleg.sprache);
  const format = portalFormat(beleg.sprache);
  const teil = { ansicht, token, t, format };
  const farbe = anbieter.farbe && ({ "--portal-farbe": anbieter.farbe.flaeche, "--portal-schrift": anbieter.farbe.schrift } as CSSProperties);
  return (
    <main className="portal" lang={beleg.sprache} data-marke={farbe ? "" : undefined} style={farbe ?? undefined}>
      <Kopf {...teil} />
      <div className="portal-inhalt">
        {dateien.some((d) => d.key === "pdf") && <Vorschau src={portalPfad(token, "datei/pdf")} titel={`${beleg.titel} ${beleg.nummer}`} />}
        <div className="stack">
          <Betraege {...teil} />
          <ZahlungKarte {...teil} />
          <Dateien {...teil} />
          <Angebot {...teil} />
        </div>
      </div>
      <PortalFuss anbieter={anbieter} gueltigBis={t.gueltigBis(format.tag(ansicht.gueltigBis))} t={t} />
    </main>
  );
}
