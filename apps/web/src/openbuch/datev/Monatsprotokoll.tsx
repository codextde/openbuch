import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { decideDatev, markDatev } from "../../server/functions/datev-verbindung.ts";
import type { DatevMonat, DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { anzahl, BELEGSTAND, LAUFSTAND } from "./begriffe.ts";
import type { Auftrag } from "./SendenDialog.tsx";

type Lauf = DatevMonat["uebertragungen"][number];
type Beleg = DatevMonat["belege"][number];
type Zeile = DatevMonate["monate"][number];
type Entscheidung = "angekommen" | "nicht_angekommen" | "nachsehen";

const Stand = ({ look: { text, ...rest } }: { look: StatusLook }) => (
  <Status {...rest} inline>
    {text}
  </Status>
);

/** Ein Monat im Einzelnen: jede Übertragung, jeder Beleg mit seinem Stand, und was man von Hand entscheiden muss */
export function Monatsprotokoll({
  uebersicht: { umgebung, dienst },
  jahr,
  zeile,
  protokoll,
  busy,
  onSenden,
}: {
  uebersicht: DatevMonate;
  jahr: number;
  zeile: Zeile;
  protokoll: DatevMonat;
  busy: boolean;
  onSenden: (auftrag: Auftrag) => void;
}) {
  const router = useRouter();
  const darfSenden = useRecht("exporte");
  const entscheiden = useServerFn(decideDatev);
  const vermerken = useServerFn(markDatev);
  const aktion = useAction();
  const [zeigtDa, setZeigtDa] = useState(false);
  const wahl = { umgebung, jahr, zeitraum: zeile.zeitraum };
  const gesperrt = busy || aktion.busy || zeile.stand === "laeuft";
  const danach = (tun: () => Promise<unknown>) =>
    void aktion.run(async () => {
      await tun();
      await router.invalidate();
    });
  const offen = protokoll.belege.filter((b) => !b.fertig);
  const schonGesendet = zeile.buchungen > zeile.buchungenOffen;
  return (
    <section className="card stack" aria-labelledby="datev-monat-heading">
      <h2 id="datev-monat-heading">{zeile.titel}</h2>
      <NoticeBanner notice={aktion.notice} />
      <Uebertragungen
        laeufe={protokoll.uebertragungen}
        darfSenden={darfSenden}
        busy={aktion.busy}
        onEntscheiden={(id, was) => danach(() => entscheiden({ data: { id, was } }))}
      />
      {offen.length > 0 && (
        <div>
          <h3>{anzahl(offen.length, "Beleg fehlt", "Belege fehlen")} bei DATEV</h3>
          <Belege
            titel="Fehlende Belege"
            belege={offen}
            {...(darfSenden && !gesperrt
              ? {
                  onSenden: (quelleId: string) => onSenden({ ...wahl, art: "belege", quellen: [quelleId] }),
                  onErledigt: (quelle: string) => danach(() => vermerken({ data: { ...wahl, quelle } })),
                }
              : {})}
          />
        </div>
      )}
      {protokoll.belege.length > offen.length && (
        <EinklappAbschnitt
          id="datev-belege-da"
          titel="Übergebene Belege"
          kurz={(protokoll.belege.length - offen.length).toLocaleString("de-DE")}
          offen={zeigtDa}
          onOffen={setZeigtDa}
        >
          <Belege titel="Bei DATEV oder der Kanzlei" belege={protokoll.belege.filter((b) => b.fertig)} />
        </EinklappAbschnitt>
      )}
      {darfSenden && zeile.stand !== "leer" && (
        <Nebenwege
          titel={zeile.titel}
          gesperrt={gesperrt}
          mitErneut={dienst === "buchungen" && schonGesendet}
          mitVermerk={zeile.buchungenOffen > 0 || offen.length > 0}
          onErneut={() => onSenden({ ...wahl, art: "erneut" })}
          onVermerk={() => danach(() => vermerken({ data: wahl }))}
        />
      )}
    </section>
  );
}

const ART = { monat: "Monat", erneut: "Ganzer Monat noch einmal", belege: "Nur Belege" } as const;

function umfang({ art, saetze, buchungen, belege, belegeOffen }: Lauf): string {
  return [
    ART[art],
    art !== "belege" && anzahl(buchungen, "Buchung", "Buchungen") + (saetze === null ? "" : ` in ${anzahl(saetze, "Satz", "Sätzen")}`),
    belege > 0 && anzahl(belege, "Beleg gesendet", "Belege gesendet"),
    belegeOffen > 0 && anzahl(belegeOffen, "Beleg fehlt", "Belege fehlen"),
  ]
    .filter(Boolean)
    .join(", ");
}

function Uebertragungen({
  laeufe,
  darfSenden,
  busy,
  onEntscheiden,
}: {
  laeufe: Lauf[];
  darfSenden: boolean;
  busy: boolean;
  onEntscheiden: (id: string, was: Entscheidung) => void;
}) {
  if (laeufe.length === 0) return <p className="muted">Von diesem Monat ging noch nichts an DATEV.</p>;
  return (
    <table className="report-table stack-table" aria-label="Übertragungen">
      <thead>
        <tr>
          <th scope="col">Übertragung</th>
          <th scope="col">Umfang</th>
          <th scope="col">Stand</th>
        </tr>
      </thead>
      <tbody>
        {laeufe.map((lauf) => (
          <tr key={lauf.id}>
            <th scope="row" data-label="Übertragung">
              {formatDateTime(lauf.erstelltAm)}
              {lauf.person && (
                <span className="small muted" style={{ display: "block" }}>
                  {lauf.person}
                </span>
              )}
            </th>
            <td data-label="Umfang">
              {umfang(lauf)}
              {lauf.dateiname && (
                <span className="small" style={{ display: "block" }}>
                  <a href={`/api/kanzlei/datev/stapel/${lauf.id}`} download>
                    Gesendeten Stapel ansehen
                  </a>
                </span>
              )}
            </td>
            <td data-label="Stand">
              <Stand look={LAUFSTAND[lauf.status]} />
              {lauf.meldung && (
                <span className="small" style={{ display: "block" }}>
                  {lauf.meldung} <Hilfe {...lauf} />
                </span>
              )}
              {lauf.fertigAm === null && lauf.meldung && (
                <span className="small muted" style={{ display: "block" }}>
                  Nächster Versuch {formatDateTime(lauf.naechsterLauf)}
                </span>
              )}
              {darfSenden && (lauf.status === "ungewiss" || lauf.status === "teilweise") && (
                <Entscheiden ungewiss={lauf.status === "ungewiss"} busy={busy} onEntscheiden={(was) => onEntscheiden(lauf.id, was)} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Hilfe = ({ hilfe, code }: { hilfe: string | null; code: string | null }) =>
  hilfe && <NewTabLink href={hilfe}>Hilfe von DATEV{code ? ` zu ${code}` : ""}</NewTabLink>;

function Entscheiden({ ungewiss, busy, onEntscheiden }: { ungewiss: boolean; busy: boolean; onEntscheiden: (was: Entscheidung) => void }) {
  const [fragt, setFragt] = useState(false);
  return (
    <div className="actions" style={{ marginTop: 8 }}>
      {ungewiss && (
        <>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onEntscheiden("nachsehen")}>
            DATEV noch einmal fragen
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setFragt(true)}>
            Nicht angekommen
          </button>
        </>
      )}
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onEntscheiden("angekommen")}>
        {ungewiss ? "Angekommen" : "Mit der Kanzlei geklärt"}
      </button>
      <ConfirmDialog
        open={fragt}
        title="Ist der Stapel sicher nicht bei DATEV?"
        confirmLabel="Nicht angekommen"
        danger
        acknowledge="Die Kanzlei hat in DATEV nachgesehen"
        onConfirm={() => onEntscheiden("nicht_angekommen")}
        onClose={() => setFragt(false)}
      >
        <p>Danach kannst du den Monat noch einmal senden. Ist der Stapel doch da, stehen alle Buchungen doppelt in der Buchführung der Kanzlei.</p>
      </ConfirmDialog>
    </div>
  );
}

function Belege({
  titel,
  belege,
  onSenden,
  onErledigt,
}: {
  titel: string;
  belege: Beleg[];
  onSenden?: (id: string) => void;
  onErledigt?: (id: string) => void;
}) {
  return (
    <table className="report-table stack-table" aria-label={titel}>
      <thead>
        <tr>
          <th scope="col">Beleg</th>
          <th scope="col">Stand</th>
          {onSenden && (
            <th scope="col">
              <span className="visually-hidden">Aktion</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {belege.map((b) => (
          <tr key={b.id}>
            <th scope="row" data-label="Beleg">
              <Quelle beleg={b} />
              <span className="small muted" style={{ display: "block" }}>
                {formatDate(b.datum)}, {b.endung.toUpperCase()}
                {b.nr > 0 ? `, Datei ${b.nr + 1}` : ""}
              </span>
            </th>
            <td data-label="Stand">
              <Stand look={b.status ? BELEGSTAND[b.status] : { text: "Noch nicht gesendet", tone: "warn" }} />
              {b.am && <span className="small muted"> {formatDateTime(b.am)}</span>}
              {b.code === "DCO01012" && (
                <span className="small muted" style={{ display: "block" }}>
                  Lag schon bei DATEV.
                </span>
              )}
              {b.fehler && !b.fertig && (
                <span className="small" style={{ display: "block" }}>
                  {b.fehler} <Hilfe {...b} />
                </span>
              )}
            </td>
            {onSenden && onErledigt && (
              <td>
                <div className="actions">
                  <button type="button" className="btn btn-sm" aria-label={`${b.name} senden`} onClick={() => onSenden(b.quelleId)}>
                    {b.status ? "Noch einmal senden" : "Senden"}
                  </button>
                  <button type="button" className="btn btn-sm" aria-label={`${b.name} als übergeben abhaken`} onClick={() => onErledigt(b.quelleId)}>
                    Anders übergeben
                  </button>
                </div>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Quelle({ beleg: { art, quelleId, name } }: { beleg: Beleg }) {
  if (art === "beleg")
    return (
      <Link to="/belege/$id" params={{ id: quelleId }}>
        {name}
      </Link>
    );
  if (art === "rechnung")
    return (
      <Link to="/rechnungen/$id" params={{ id: quelleId }}>
        {name}
      </Link>
    );
  return name;
}

function Nebenwege({
  titel,
  gesperrt,
  mitErneut,
  mitVermerk,
  onErneut,
  onVermerk,
}: {
  titel: string;
  gesperrt: boolean;
  mitErneut: boolean;
  mitVermerk: boolean;
  onErneut: () => void;
  onVermerk: () => void;
}) {
  const [frage, setFrage] = useState<"erneut" | "vermerk" | null>(null);
  return (
    <div className="actions">
      {mitVermerk && (
        <button type="button" className="btn" disabled={gesperrt} onClick={() => setFrage("vermerk")}>
          Schon anders übergeben
        </button>
      )}
      {mitErneut && (
        <button type="button" className="btn" disabled={gesperrt} onClick={() => setFrage("erneut")}>
          Ganzen Monat noch einmal senden
        </button>
      )}
      <ConfirmDialog
        open={frage === "vermerk"}
        title={`${titel} als übergeben vermerken?`}
        confirmLabel="Als übergeben vermerken"
        onConfirm={onVermerk}
        onClose={() => setFrage(null)}
      >
        <p>Für Monate, die deine Kanzlei schon als Datei oder auf Papier hat. OpenBuch sendet dann nur noch, was später dazukommt.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={frage === "erneut"}
        title={`${titel} noch einmal ganz an DATEV senden?`}
        confirmLabel="Noch einmal senden"
        danger
        acknowledge="Die Kanzlei hat den ersten Stapel gelöscht oder nicht verarbeitet"
        onConfirm={onErneut}
        onClose={() => setFrage(null)}
      >
        <p>Alle Buchungen des Monats gehen als neuer Stapel hinaus. Verarbeitet die Kanzlei beide, steht jede Buchung doppelt.</p>
      </ConfirmDialog>
    </div>
  );
}
