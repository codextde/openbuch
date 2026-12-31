import { formatEuro } from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import type { TopfBericht } from "../../server/modules/liquiditaet/index.ts";
import { RechtLink } from "../../openbuch/rechte/use-recht.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../MoreActionsMenu.tsx";
import { regelText, type TopfZeile } from "./topf-eingabe.ts";

/** Ein Topf mit Stand, Regel, Ziel und den letzten Bewegungen */
export function TopfKarte({
  topf,
  daten,
  menu,
  busy,
  onUeberweisen,
  onRueckgaengig,
}: {
  topf: TopfZeile;
  daten: TopfBericht;
  menu: ActionMenuItem[];
  busy: boolean;
  /** null ohne Rücklagekonto, bei leerem Topf oder wenn alles schon in einer Überweisung steht */
  onUeberweisen: (() => void) | null;
  onRueckgaengig: (bewegungId: string) => void;
}) {
  const { id, name, stand, ziel, verlauf } = topf;
  return (
    <section className="card topf" aria-labelledby={`topf-${id}`}>
      <div className="topf-kopf">
        <h2 id={`topf-${id}`}>{name}</h2>
        <MoreActionsMenu label={`Aktionen für ${name}`} items={menu} />
      </div>
      <div className="topf-stand">{formatEuro(stand)}</div>
      {ziel !== null && (
        <>
          <progress max={ziel} value={stand} aria-label={`Stand von ${name} zum Ziel`} />
          <p className="small muted">
            {stand >= ziel ? "Ziel erreicht" : `noch ${formatEuro(ziel - stand)}`} · Ziel {formatEuro(ziel)}
          </p>
        </>
      )}
      <p className="small muted">{regelText(topf, daten)}</p>
      {topf.unterwegs.map((u) => (
        <p key={u.ueberweisungId} className="small" style={{ margin: 0 }}>
          {formatEuro(u.betrag)} aufs Rücklagekonto {u.vorbereitet ? "vorbereitet" : "unterwegs"}.{" "}
          <RechtLink {...(u.vorbereitet ? { to: "/ueberweisungen", search: { zahlung: `eigen:${u.ueberweisungId}` } } : { to: "/ueberweisungen/erzeugt" })}>
            {u.vorbereitet ? "Prüfen und senden" : "Ansehen"}
          </RechtLink>
        </p>
      ))}
      {onUeberweisen && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onUeberweisen}>
          Aufs Rücklagekonto überweisen
        </button>
      )}
      {verlauf.length > 0 ? (
        <ul className="topf-verlauf small" aria-label={`Letzte Bewegungen in ${name}`}>
          {verlauf.map((v) => (
            <li key={v.key}>
              <span className="muted">{formatDate(v.datum)}</span>
              <span className="topf-text">{v.text || (v.betrag > 0 ? "Hineingelegt" : "Herausgenommen")}</span>
              {v.bewegungId && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => onRueckgaengig(v.bewegungId!)}
                  aria-label={`${v.text || "Bewegung"} rückgängig`}
                >
                  Rückgängig
                </button>
              )}
              <span className="num">
                {v.betrag > 0 ? "+" : ""}
                {formatEuro(v.betrag)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">Noch keine passende Einnahme seit dem Anlegen.</p>
      )}
    </section>
  );
}
