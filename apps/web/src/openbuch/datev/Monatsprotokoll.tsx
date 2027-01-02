import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { decideDatev, markDatev } from "../../server/functions/datev-verbindung.ts";
import type { DatevMonat, DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { anzahl, BELEGSTAND, LAUFSTAND, nameUndZeit, vonHand } from "./begriffe.ts";
import { Entscheiden, type Entscheidung } from "./Entscheiden.tsx";
import { Nebenwege } from "./Nebenwege.tsx";
import type { Sendewunsch } from "./SendenDialog.tsx";

type Lauf = DatevMonat["uebertragungen"][number];
type Beleg = DatevMonat["belege"][number];
type Zeile = DatevMonate["monate"][number];

const Stand = ({ look: { text, ...rest } }: { look: StatusLook & { detail?: string } }) => (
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
  onSenden: (wunsch: Sendewunsch) => void;
}) {
  const router = useRouter();
  const darfSenden = useRecht("exporte");
  const entscheiden = useServerFn(decideDatev);
  const vermerken = useServerFn(markDatev);
  const aktion = useAction();
  const [zeigtDa, setZeigtDa] = useState(false);
  const wahl = { umgebung, jahr, zeitraum: zeile.zeitraum };
  const wunsch = { zeitraum: zeile.zeitraum, titel: zeile.titel };
  const gesperrt = busy || aktion.busy || zeile.stand === "laeuft";
  /** Liefert `tun` einen Text, steht er danach als Meldung da */
  const danach = async (tun: () => Promise<unknown>) => {
    // let: die Antwort für die Person, die geklickt hat
    let antwort: unknown = null;
    const geklappt = await aktion.run(async () => {
      antwort = await tun();
      await router.invalidate();
    });
    if (geklappt && typeof antwort === "string") aktion.setNotice({ tone: "info", text: antwort });
  };
  const offen = protokoll.belege.filter((b) => !b.fertig);
  const ohneVerweis = protokoll.belege.filter((b) => b.ohneVerweis);
  const { vermerk } = protokoll;
  const schonGesendet = zeile.buchungen > zeile.buchungenOffen;
  return (
    <section className="card stack" aria-labelledby="datev-monat-heading">
      <h2 id="datev-monat-heading">{zeile.titel}</h2>
      <NoticeBanner notice={aktion.notice} />
      <Uebertragungen
        laeufe={protokoll.uebertragungen}
        titel={zeile.titel}
        stapelGesperrt={protokoll.stapelGesperrt}
        darfSenden={darfSenden}
        busy={aktion.busy}
        onEntscheiden={(id, was) => danach(() => entscheiden({ data: { id, was } }))}
        onFragen={(id) =>
          danach(async () => {
            const { antwort } = await entscheiden({ data: { id, was: "nachsehen" } });
            return antwort;
          })
        }
      />
      {offen.length > 0 && (
        <div>
          <h3>{anzahl(offen.length, "Beleg fehlt", "Belege fehlen")} bei DATEV</h3>
          <Belege
            titel="Fehlende Belege"
            belege={offen}
            {...(darfSenden && !gesperrt
              ? {
                  onSenden: (quelleId: string) => onSenden({ ...wunsch, art: "belege", quellen: [quelleId] }),
                  onErledigt: (quelle: string) => danach(() => vermerken({ data: { ...wahl, was: "beleg", quelle } })),
                }
              : {})}
          />
        </div>
      )}
      {ohneVerweis.length > 0 && (
        <div>
          <h3>{anzahl(ohneVerweis.length, "Beleg ist", "Belege sind")} nicht verknüpft</h3>
          <p className="small muted">
            Kam ein Beleg erst nach dem Stapel an oder hat die Kanzlei die Buchungen als Datei, steht bei DATEV die Buchung ohne Bild und das Bild ohne Buchung,
            bis sie beides von Hand verknüpft.
          </p>
          <Belege
            titel="Nicht verknüpfte Belege"
            belege={ohneVerweis}
            {...(darfSenden && !gesperrt
              ? { onVerknuepft: (quelle: string) => danach(() => vermerken({ data: { ...wahl, was: "verknuepft", quelle } })) }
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
          vermerk={zeile.buchungenOffen > 0 || offen.length > 0 ? vermerk : null}
          onErneut={() => onSenden({ ...wunsch, art: "erneut" })}
          onVermerk={(buchungen) => danach(() => vermerken({ data: { ...wahl, was: "monat", buchungen } }))}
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
  titel,
  stapelGesperrt,
  darfSenden,
  busy,
  onEntscheiden,
  onFragen,
}: {
  laeufe: Lauf[];
  titel: string;
  stapelGesperrt: boolean;
  darfSenden: boolean;
  busy: boolean;
  onEntscheiden: (id: string, was: Entscheidung) => void;
  onFragen: (id: string) => void;
}) {
  if (laeufe.length === 0) return <p className="muted">OpenBuch hat zu diesem Monat keine Übertragung vermerkt.</p>;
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
                  {stapelGesperrt ? (
                    "Der gesendete Stapel nennt Namen aus dem Lohn. Ansehen darf ihn, wer das Recht für den Lohn hat."
                  ) : (
                    <a href={`/api/kanzlei/datev/stapel/${lauf.id}`} download>
                      Gesendeten Stapel ansehen
                    </a>
                  )}
                </span>
              )}
            </td>
            <td data-label="Stand">
              <Stand look={vonHand(LAUFSTAND[lauf.status], lauf.entschieden)} />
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
              {darfSenden && (lauf.status === "ungewiss" || (lauf.status === "doppelt" && !lauf.entschieden)) && (
                <Entscheiden
                  status={lauf.status}
                  titel={titel}
                  busy={busy}
                  onFragen={lauf.status === "ungewiss" && lauf.fragbar ? () => onFragen(lauf.id) : null}
                  onEntscheiden={(was) => onEntscheiden(lauf.id, was)}
                />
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

function Belege({
  titel,
  belege,
  onSenden,
  onErledigt,
  onVerknuepft,
}: {
  titel: string;
  belege: Beleg[];
  onSenden?: (id: string) => void;
  onErledigt?: (id: string) => void;
  onVerknuepft?: (id: string) => void;
}) {
  return (
    <table className="report-table stack-table" aria-label={titel}>
      <thead>
        <tr>
          <th scope="col">Beleg</th>
          <th scope="col">Stand</th>
          {(onSenden || onVerknuepft) && (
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
              <Stand look={b.status ? vonHand(BELEGSTAND[b.status], b.bestaetigt) : { text: "Noch nicht gesendet", tone: "warn" }} />
              {b.am && <span className="small muted"> {formatDateTime(b.am)}</span>}
              {b.verknuepft && (
                <span className="small muted" style={{ display: "block" }}>
                  Verknüpft laut {nameUndZeit(b.verknuepft)}
                </span>
              )}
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
            {onVerknuepft && (
              <td>
                <button type="button" className="btn btn-sm" aria-label={`${b.name} als verknüpft abhaken`} onClick={() => onVerknuepft(b.quelleId)}>
                  Ist verknüpft
                </button>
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
