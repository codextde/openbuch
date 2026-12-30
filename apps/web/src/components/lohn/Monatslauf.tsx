import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getLohn, monatFestschreibenFn } from "../../server/functions/lohn.ts";
import { Accordion } from "../Accordion.tsx";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status, type StatusLook } from "../Status.tsx";

/* Der Monat als Ganzes: Prüfung und gemeinsames Festschreiben, danach was ansteht, im Dezember und Januar der Jahreswechsel */

type Lohn = Awaited<ReturnType<typeof getLohn>>;

const SCHWERE: Record<Lohn["pruefung"][number]["schwere"], StatusLook> = {
  sperrt: { text: "Fehlt", tone: "danger" },
  auffaellig: { text: "Prüfen", tone: "warn" },
  offen: { text: "Offen" },
};

/** Link auf eine Seite der App oder einen Anker; der Router liest die Suche aus der Adresse */
function Ziel({ link, children }: { link: string; children: string }) {
  if (link.startsWith("#")) return <a href={link}>{children}</a>;
  return <Link to={link}>{children}</Link>;
}

const zielName = (p: { wer: string; link: string }) => (p.link === "/lohn/elstam" ? "Steuermerkmale" : p.wer ? "Stammdaten" : "Einstellungen");

export function MonatPruefen({ data }: { data: Lohn }) {
  const router = useRouter();
  const festschreiben = useServerFn(monatFestschreibenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [fragen, setFragen] = useState(false);
  const { year, month, name, zeilen } = data.monat;
  const entwuerfe = zeilen.flatMap((z) => z.payslips.filter((p) => !p.lockedAt));
  if (entwuerfe.length === 0 && data.pruefung.length === 0 && !notice) return null;
  const summe = (wert: (p: (typeof entwuerfe)[number]) => number) => formatEuro(entwuerfe.reduce((s, p) => s + wert(p), 0));
  const gegenpruefen = entwuerfe.some((p) => p.gegenpruefen);
  const anzahl = entwuerfe.length === 1 ? "Entwurf" : `alle ${entwuerfe.length} Entwürfe`;

  const absenden = () =>
    void run(async () => {
      const r = await festschreiben({ data: { year, month, gegengeprueft: gegenpruefen } });
      await router.invalidate();
      const fertig =
        r.festgeschrieben === 1 ? "Eine Abrechnung festgeschrieben und gebucht." : `${r.festgeschrieben} Abrechnungen festgeschrieben und gebucht.`;
      setNotice(
        r.fehler.length > 0
          ? { tone: "danger", text: `${fertig} Noch Entwurf: ${r.fehler.map((f) => `${f.name}: ${f.meldung}`).join(" ")}` }
          : { tone: "ok", text: fertig, fokus: true },
      );
    });

  return (
    <section className="card stack" aria-labelledby="pruefen-heading">
      <h2 id="pruefen-heading" style={{ margin: 0 }}>
        Prüfen und festschreiben
      </h2>
      {data.pruefung.length > 0 && (
        <ul className="lohn-verlauf">
          {data.pruefung.map((p) => (
            <li key={`${p.link}-${p.text}`}>
              <div>
                {p.wer && <strong>{p.wer}: </strong>}
                {p.text} {p.link && <Ziel link={p.link}>{zielName(p)}</Ziel>}
              </div>
              <Status tone={SCHWERE[p.schwere].tone} inline>
                {SCHWERE[p.schwere].text}
              </Status>
            </li>
          ))}
        </ul>
      )}
      {data.pruefung.length === 0 && entwuerfe.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Nichts fehlt und nichts weicht auffällig vom Vormonat ab.
        </p>
      )}
      {entwuerfe.length > 0 && (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setFragen(true)}>
            {entwuerfe.length === 1 ? "Entwurf festschreiben" : `Alle ${entwuerfe.length} Entwürfe festschreiben`}
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragen}
        title={`Lohn ${name} festschreiben?`}
        facts={[
          { label: "Abrechnungen", value: String(entwuerfe.length) },
          { label: "Brutto", value: summe((p) => p.brutto) },
          { label: "Arbeitgeber zusätzlich", value: summe((p) => p.svArbeitgeber) },
          { label: "Auszahlung", value: summe((p) => p.auszahlung), strong: true },
        ]}
        confirmLabel="Festschreiben"
        {...(gegenpruefen ? { acknowledge: "Gegen ein Lohnprogramm oder die Steuerberatung gegengeprüft" } : {})}
        onConfirm={absenden}
        onClose={() => setFragen(false)}
      >
        <p>
          {entwuerfe.length === 1 ? "Schreibt den Entwurf fest und bucht ihn." : `Schreibt ${anzahl} fest und bucht sie.`} Danach geht eine Korrektur nur mit
          Storno.
        </p>
      </ConfirmDialog>
    </section>
  );
}

/** Termine nach dem Festschreiben: Löhne, Beiträge, Meldungen und Lohnsteuer */
export function WasAnsteht({ data }: { data: Lohn }) {
  if (data.folgen.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="ansteht-heading">
      <h2 id="ansteht-heading" style={{ margin: 0 }}>
        Was jetzt ansteht
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Bis</th>
            <th scope="col">Was</th>
            <th scope="col" className="num">
              Betrag
            </th>
            <th scope="col">Stand</th>
          </tr>
        </thead>
        <tbody>
          {data.folgen.map((f) => (
            <tr key={f.id}>
              <td data-label="Bis">{formatDate(f.bis)}</td>
              <th scope="row" data-label="Was">
                <Ziel link={f.link}>{f.text}</Ziel>
              </th>
              <td className="num" data-label="Betrag">
                {f.betrag === null ? "" : formatEuro(f.betrag)}
              </td>
              <td data-label="Stand">
                {f.erledigt === null ? (
                  ""
                ) : (
                  <Status tone={f.erledigt ? "ok" : f.bis < data.today ? "danger" : undefined} inline>
                    {f.erledigt ? "Erledigt" : f.bis < data.today ? "Überfällig" : "Offen"}
                  </Status>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Checkliste im Dezember und Januar */
export function Jahreswechsel({ data }: { data: Lohn }) {
  const [offen, setOffen] = useState(false);
  if (data.wechsel.length === 0) return null;
  const neu = data.monat.month === 12 ? data.monat.year + 1 : data.monat.year;
  const pruefen = data.wechsel.filter((p) => p.pruefen).length;
  return (
    <Accordion>
      <EinklappAbschnitt
        id="jahreswechsel"
        titel={`Jahreswechsel ${neu}`}
        kurz={pruefen === 1 ? "ein Punkt zu prüfen" : `${pruefen} Punkte zu prüfen`}
        offen={offen}
        onOffen={setOffen}
        ebene={2}
      >
        <ul className="lohn-verlauf">
          {data.wechsel.map((p) => (
            <li key={`${p.link}-${p.text}`}>
              <div>
                {p.wer && <strong>{p.wer}: </strong>}
                {p.text}
              </div>
              {p.link && (
                <span className="small">
                  <Ziel link={p.link}>Öffnen</Ziel>
                </span>
              )}
            </li>
          ))}
        </ul>
      </EinklappAbschnitt>
    </Accordion>
  );
}
