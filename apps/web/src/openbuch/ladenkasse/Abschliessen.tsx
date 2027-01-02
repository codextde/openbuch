import { type Cents, datumDeutsch, formatEuro, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bucheOffeneKassentageFn, type getKassenabschluss, schliesseKassentagFn } from "../../server/functions/ladenkasse.ts";
import { RechtLink } from "../rechte/use-recht.tsx";
import { useAbschlussdruck } from "./Kassenbon.tsx";
import { mitKassenfehler } from "./verbindung.ts";

type Daten = Awaited<ReturnType<typeof getKassenabschluss>>;
type Stand = NonNullable<Daten["stand"]>;

const vorzeichen = (cents: Cents) => `${cents > 0 ? "+" : ""}${formatEuro(cents)}`;

function Zeile({ label, children, wichtig = false }: { label: string; children: ReactNode; wichtig?: boolean }) {
  return (
    <div data-wichtig={wichtig || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Der Abschluss auf Papier oder als PDF zum Aufheben */
function Blattknoepfe({ id, nummer, busy, onDrucken }: { id: string; nummer: number; busy: boolean; onDrucken: (id: string) => void }) {
  return (
    <span className="actions">
      <button type="button" className="btn btn-sm" aria-label={`Abschluss ${nummer} drucken`} disabled={busy} onClick={() => onDrucken(id)}>
        Drucken
      </button>
      <a className="btn btn-sm" aria-label={`Abschluss ${nummer} als PDF`} href={`/api/ladenkasse/abschluss/${id}`} download>
        PDF
      </a>
    </span>
  );
}

interface Fertig {
  id: string;
  nummer: number;
  notice: Notice;
}

function Zaehlen({ daten, stand, onFertig }: { daten: Daten; stand: Stand; onFertig: (fertig: Fertig) => void }) {
  const router = useRouter();
  const schliesse = useServerFn(schliesseKassentagFn);
  const { busy, notice, run } = useAction();
  const [text, setText] = useState("");
  const gezaehlt = text.trim() ? parseEuro(text) : null;
  const pruefung = useSubmitCheck({ gezaehlt: text.trim() && (gezaehlt === null || gezaehlt < 0) ? "Trag den Betrag ein, etwa 312,50." : null });
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefung.check()) return;
    const fertig = await run(async () => {
      const { tagId, zNummer, buchungsfehler, differenz } = await mitKassenfehler(
        schliesse({ data: { kasseId: daten.id, gezaehlt, bestand: stand.bestand } }),
        "Lade die Seite neu, sie zeigt dir, ob der Tag abgeschlossen ist.",
      );
      const gebucht = daten.test
        ? "Eine Testkasse bucht nichts."
        : buchungsfehler
          ? `Ins Kassenbuch kam er noch nicht: ${buchungsfehler}`
          : "Die Tagessumme steht im Kassenbuch.";
      const offen =
        differenz === 0 || daten.test
          ? ""
          : ` Die Differenz von ${vorzeichen(differenz)} fehlt dort noch: Nenn im Kassenbuch die Ursache, dann bucht OpenBuch sie.`;
      onFertig({ id: tagId, nummer: zNummer, notice: { tone: "ok", text: `Abschluss ${zNummer} ist fertig. ${gebucht}${offen}` } });
    });
    // Auch nach einem Fehler: Hat inzwischen jemand verkauft, zeigt die Seite den neuen Bestand
    await router.invalidate();
    if (fertig) setText("");
  };
  return (
    <form ref={pruefung.form} className="card stack lk-abschluss" noValidate onSubmit={absenden} aria-labelledby="lk-tag">
      <h2 id="lk-tag" style={{ margin: 0 }}>
        Kassentag {datumDeutsch(stand.tag)}
      </h2>
      <dl className="lk-summen">
        <Zeile label="Umsatz bar">{formatEuro(stand.umsatz.bar)}</Zeile>
        <Zeile label="Umsatz mit Karte">{formatEuro(stand.umsatz.karte)}</Zeile>
        <Zeile label="Belege">{stand.umsatz.belege}</Zeile>
        <Zeile label="Bargeld am Anfang">{formatEuro(stand.anfangsbestand)}</Zeile>
        <Zeile label="Bargeld laut Kasse" wichtig>
          {formatEuro(stand.bestand)}
        </Zeile>
      </dl>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <Field
          label="Gezähltes Bargeld (€)"
          hint="Zähl alles in der Kasse, auch das Wechselgeld. Leer heißt: nicht gezählt."
          error={pruefung.error("gezaehlt")}
        >
          {(feld) => <input {...feld} type="text" inputMode="decimal" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />}
        </Field>
        {gezaehlt !== null && gezaehlt !== stand.bestand && (
          <p className="banner banner-warn" role="status">
            Differenz {vorzeichen(gezaehlt - stand.bestand)}. Zähl noch einmal nach. Bleibt sie, hält ein eigener Beleg sie fest, und du buchst sie danach im
            Kassenbuch mit ihrer Ursache.
          </p>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Der Abschluss lässt sich danach nicht ändern. Mit dem nächsten Verkauf beginnt ein neuer Kassentag.
        </p>
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <Link to="/ladenkasse/verkaufen" search={{ kasse: daten.id }} className="btn">
          Zurück zum Verkaufen
        </Link>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Wird abgeschlossen …" : "Tag abschließen"}
        </button>
      </div>
    </form>
  );
}

interface Tabelle {
  letzte: Daten["letzte"];
  busy: boolean;
  onBuchen: () => void;
  onDrucken: (id: string) => void;
}

function Abschlusstabelle({ letzte, busy, onBuchen, onDrucken }: Tabelle) {
  return (
    <section className="card stack" aria-labelledby="lk-letzte">
      <h2 id="lk-letzte" style={{ margin: 0 }}>
        Letzte Abschlüsse
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Abschluss</th>
            <th scope="col">Kassentag</th>
            <th scope="col" className="num">
              Umsatz bar
            </th>
            <th scope="col" className="num">
              Umsatz Karte
            </th>
            <th scope="col" className="num">
              Bargeld
            </th>
            <th scope="col">Stand</th>
            <th scope="col">Blatt</th>
          </tr>
        </thead>
        <tbody>
          {letzte.map((a) => (
            <tr key={a.id}>
              <th scope="row" data-label="Abschluss">
                {a.zNummer}
              </th>
              <td data-label="Kassentag">{datumDeutsch(a.tag)}</td>
              <td className="num" data-label="Umsatz bar">
                {formatEuro(a.umsatz.bar)}
              </td>
              <td className="num" data-label="Umsatz Karte">
                {formatEuro(a.umsatz.karte)}
              </td>
              <td className="num" data-label="Bargeld">
                {formatEuro(a.bestand)}
              </td>
              <td data-label="Stand">
                {a.offen ? (
                  <Status tone="warn" emphasis="notice">
                    Nicht im Kassenbuch
                  </Status>
                ) : (
                  <Status tone="ok">{a.gezaehlt === null ? "Nicht gezählt" : "Gezählt"}</Status>
                )}
              </td>
              <td data-label="Blatt">
                <Blattknoepfe id={a.id} nummer={a.zNummer} busy={busy} onDrucken={onDrucken} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {letzte.some((a) => a.offen) && (
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onBuchen}>
            Ins Kassenbuch übernehmen
          </button>
        </div>
      )}
    </section>
  );
}

/** Der Kassierer hat „Karte“ getippt, ohne dass das Gerät der Kasse es bestätigt hat */
function KartenOhneGeraet({ karten }: { karten: Daten["karten"] }) {
  return (
    <section className="card stack" aria-labelledby="lk-karten">
      <h2 id="lk-karten" style={{ margin: 0 }}>
        Karte ohne Bestätigung vom Gerät
      </h2>
      <p style={{ margin: 0 }}>Vergleich diese Zahlungen der letzten 30 Tage mit der Abrechnung deines Kartenanbieters.</p>
      <ul className="lk-liste">
        {karten.map((k) => (
          <li key={k.nummer}>
            <div>
              <strong>
                Beleg {k.nummer} vom {datumDeutsch(k.tag)}, {formatEuro(k.betrag)}
              </strong>
              <span className="small muted">
                {k.bediener}: {k.grund}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Abschliessen({ daten }: { daten: Daten }) {
  const router = useRouter();
  const buche = useServerFn(bucheOffeneKassentageFn);
  const { busy, notice, setNotice, run } = useAction();
  const { drucke, druck } = useAbschlussdruck();
  const [fertig, setFertig] = useState<Fertig | null>(null);
  const drucken = (id: string) => void run(() => drucke(id));
  const buchen = () =>
    run(async () => {
      const fehler = await buche();
      await router.invalidate();
      setNotice(
        fehler.length > 0
          ? { tone: "danger", text: fehler.map((f) => `${f.text}: ${f.fehler}`).join(" ") }
          : { tone: "ok", text: "Alle Abschlüsse stehen im Kassenbuch." },
      );
    });
  return (
    <>
      <NoticeBanner notice={notice} />
      {fertig && (
        <div className="stack">
          <NoticeBanner notice={fertig.notice} />
          <Blattknoepfe id={fertig.id} nummer={fertig.nummer} busy={busy} onDrucken={drucken} />
        </div>
      )}
      {daten.stand ? (
        <Zaehlen daten={daten} stand={daten.stand} onFertig={setFertig} />
      ) : (
        <section className="card stack" aria-label="Kassentag">
          <p style={{ margin: 0 }}>Seit dem letzten Abschluss war nichts an dieser Kasse.</p>
          <div className="actions">
            <RechtLink to="/kasse" className="btn">
              Zum Kassenbuch
            </RechtLink>
            <Link to="/ladenkasse/verkaufen" search={{ kasse: daten.id }} className="btn btn-primary">
              Verkaufen
            </Link>
          </div>
        </section>
      )}
      {daten.karten.length > 0 && <KartenOhneGeraet karten={daten.karten} />}
      {daten.letzte.length > 0 && <Abschlusstabelle letzte={daten.letzte} busy={busy} onBuchen={() => void buchen()} onDrucken={drucken} />}
      {druck}
    </>
  );
}
