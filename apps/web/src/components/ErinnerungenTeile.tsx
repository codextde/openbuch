import { DUNNING_LEVELS, formatEuro, jeMahnmail } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { bestaetigung, type Erinnerung, erinnerungenText, gemeinsameFrist, mitMahnung, wartendText, zeilenHinweise } from "../lib/erinnerungen.ts";
import { formatDate } from "../lib/format.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/* Bausteine der Seite „Mahnlauf“ (#4064) */

/** Der Hinweis, warum sich nichts senden lässt; die gesperrten Knöpfe zeigen darauf */
export const OHNE_ZUGANG_ID = "erinnerungen-ohne-zugang";

interface Auswahl {
  liste: readonly (Erinnerung & { grund?: string })[];
  auswahl: readonly Erinnerung[];
  alle: () => void;
  umschalten: (id: string) => void;
}

/** Mahnungen zur Auswahl mit Empfänger und Summe; Stufe, Kosten und nach einem gescheiterten Versand der Grund stehen darunter */
export function ErinnerungenTabelle({ auswahl: { liste, auswahl, alle, umschalten } }: { auswahl: Auswahl }) {
  const gewaehlt = new Set(auswahl.map((e) => e.id));
  return (
    <div className="table freigabe-tabelle">
      <div className="table-row head erinnerung-zeile">
        <input
          type="checkbox"
          className="row-check"
          aria-label="Alle auswählen"
          checked={gewaehlt.size === liste.length}
          ref={(el) => {
            if (el) el.indeterminate = gewaehlt.size > 0 && gewaehlt.size < liste.length;
          }}
          onChange={alle}
        />
        <div>Rechnung</div>
        <div>Empfänger</div>
        <div>Fällig</div>
        <div className="num">Summe</div>
      </div>
      {liste.map((e) => (
        <div key={e.id} className="table-row erinnerung-zeile">
          <input
            type="checkbox"
            className="row-check"
            aria-label={`${e.customer}, ${e.number} auswählen`}
            checked={gewaehlt.has(e.id)}
            onChange={() => umschalten(e.id)}
          />
          <div>
            <Link to="/rechnungen/$id" params={{ id: e.id }}>
              {e.customer}
            </Link>
            <span className="small muted" style={{ display: "block" }}>
              <span className="mono">{e.number}</span> · {DUNNING_LEVELS[e.level].label}
            </span>
          </div>
          <div className="small">{e.empfaenger}</div>
          <div className="small">
            <span className="erinnerung-faellig">fällig </span>
            {formatDate(e.dueDate)}
          </div>
          <div className="num">{formatEuro(e.total)}</div>
          {zeilenHinweise(e, liste).map((text) => (
            <div key={text} className="small muted erinnerung-grund">
              {text}
            </div>
          ))}
          {e.hinweise.map(({ text, kontaktId }) => (
            <div key={text} className="small erinnerung-grund">
              {text}{" "}
              {kontaktId && (
                <Link to="/kontakte/$id" params={{ id: kontaktId }}>
                  Kontakt ansehen
                </Link>
              )}
            </div>
          ))}
          {e.grund && <div className="small erinnerung-grund">{e.grund}</div>}
        </div>
      ))}
    </div>
  );
}

/** Knopf zum Senden mit Rückfrage; `children` nennt, was an diesen Erinnerungen besonders ist */
export function ErinnerungenSenden({
  erinnerungen,
  erneut = false,
  gesperrt,
  primaer = false,
  onSenden,
  children,
}: {
  erinnerungen: readonly Erinnerung[];
  /** Der letzte Versuch scheiterte: dieselbe Mahnung mit ihrer Frist oder eine neue */
  erneut?: boolean;
  /** Ohne E-Mail-Zugang */
  gesperrt: boolean;
  primaer?: boolean;
  onSenden: (erinnerungen: readonly Erinnerung[]) => void;
  children?: ReactNode;
}) {
  const [frage, setFrage] = useState(false);
  const mahnung = mitMahnung(erinnerungen);
  const text = `${erinnerungenText(erinnerungen.length, mahnung)} ${erneut ? "erneut senden" : "senden"}`;
  const eine = erinnerungen.length === 1;
  const mails = jeMahnmail(erinnerungen).length;
  return (
    <>
      <div className="actions">
        <button
          type="button"
          className={primaer ? "btn btn-primary" : "btn"}
          disabled={gesperrt || erinnerungen.length === 0}
          aria-describedby={gesperrt ? OHNE_ZUGANG_ID : undefined}
          onClick={() => setFrage(true)}
        >
          {erinnerungen.length === 0 ? "Zahlungserinnerungen senden" : text}
        </button>
        {erinnerungen.length === 0 && <span className="small muted">Keine ausgewählt</span>}
      </div>
      <ConfirmDialog
        open={frage}
        title={`${text}?`}
        confirmLabel="Senden"
        facts={bestaetigung(erinnerungen, erneut ? undefined : gemeinsameFrist(erinnerungen))}
        onConfirm={() => onSenden(erinnerungen)}
        onClose={() => setFrage(false)}
      >
        {children}
        <p>
          {eine ? "Sie geht" : "Jede geht"} als PDF mit der Vorlage ihrer Stufe an {eine ? "diese Adresse" : "die Adresse aus der Liste"}
          {mahnung ? "" : ", ohne Gebühr und Zinsen"}. Haben prüft {eine ? "die" : "jede"} Rechnung unmittelbar davor noch einmal.
        </p>
        {mails < erinnerungen.length && (
          <p>
            {erinnerungen.length} Schreiben in {mails === 1 ? "einer E-Mail" : `${mails} E-Mails`}: Wer mehrere bekommt, erhält sie zusammen.
          </p>
        )}
        <p>Eine gesendete E-Mail lässt sich nicht zurückholen.</p>
      </ConfirmDialog>
    </>
  );
}

/** Im Mahnwesen: der Weg zur Freigabe, sobald etwas ansteht */
export function ErinnerungenHinweis({ anzahl }: { anzahl: Parameters<typeof wartendText>[0] }) {
  const text = wartendText(anzahl);
  if (!text) return null;
  return (
    <div className={`banner ${anzahl.nichtGesendet > 0 ? "banner-warn" : "banner-info"}`}>
      <span>
        {text} <Link to="/rechnungen/mahnwesen/freigeben">Ansehen</Link>
      </span>
    </div>
  );
}
