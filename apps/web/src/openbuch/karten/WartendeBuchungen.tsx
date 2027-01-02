import { formatEuro } from "@haben/core";
import { useId, useState } from "react";
import { type Kartenzeile, KartenZeilen } from "./KartenZeilen.tsx";
import { type Karte, richtungText } from "./texte.ts";
import type { KartenAntworten } from "./use-karten-antwort.ts";

/* Buchungen, deren Richtung nichts belegt: je Gruppe der Grund, die Buchungen und was sich antworten lässt. Alles andere läuft weiter */

type Gruppe = Karte["wartend"][number];
type Wartend = Gruppe["zeilen"][number];

interface Props {
  wartend: Karte["wartend"];
  anbieter: string;
  darf: boolean;
  antworten: KartenAntworten;
  imSchritt: boolean;
}

const RICHTUNGEN = [
  [-1, "Geld raus"],
  [1, "Geld rein"],
] as const;

const ohneRichtung = (z: Wartend): Kartenzeile => ({ ...z, betrag: z.genannt === null ? null : Math.abs(z.genannt) });

function Auslassen({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" className="btn" disabled={busy} onClick={onClick}>
      Nicht übernehmen
    </button>
  );
}

/** Eine Antwort für alle Buchungen dieser Art, auch für spätere */
function NachArt({ gruppe, darf, antworten: { busy, antworte }, beschriftung }: TeilProps) {
  return (
    <>
      <KartenZeilen zeilen={gruppe.zeilen.map(ohneRichtung)} beschriftung={beschriftung} />
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          {RICHTUNGEN.map(([richtung, text]) => (
            <button key={richtung} type="button" className="btn" disabled={busy} onClick={() => void antworte({ art: gruppe.art, richtung })}>
              {text}
            </button>
          ))}
          <Auslassen busy={busy} onClick={() => void antworte({ art: gruppe.art, richtung: 0 })} />
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Die Antwort gilt auch für spätere Buchungen dieser Art.
      </p>
    </>
  );
}

/** Jede Buchung für sich: Die Antwort gilt den angekreuzten */
function Einzeln({ gruppe, darf, antworten: { busy, antworte }, beschriftung }: TeilProps) {
  const [ohne, setOhne] = useState<ReadonlySet<string>>(new Set());
  const ids = gruppe.zeilen.flatMap((z) => (ohne.has(z.id) ? [] : z.id));
  const umschalten = (id: string, an: boolean) => setOhne((bisher) => new Set(an ? [...bisher].filter((x) => x !== id) : [...bisher, id]));
  return (
    <>
      <KartenZeilen
        zeilen={gruppe.zeilen.map(ohneRichtung)}
        beschriftung={beschriftung}
        vorn={
          darf
            ? (z, inhalt) => (
                <label className="checkbox" style={{ flex: 1, minWidth: 0 }}>
                  <input type="checkbox" checked={!ohne.has(z.id)} disabled={busy} onChange={(event) => umschalten(z.id, event.target.checked)} />
                  {inhalt}
                </label>
              )
            : undefined
        }
      />
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          {RICHTUNGEN.map(([richtung, text]) => (
            <button key={richtung} type="button" className="btn" disabled={busy || ids.length === 0} onClick={() => void antworte({ ids, richtung })}>
              {text}
            </button>
          ))}
          <Auslassen busy={busy || ids.length === 0} onClick={() => void antworte({ ids, richtung: 0 })} />
        </div>
      )}
      {darf && gruppe.zeilen.length > 1 && (
        <p className="small muted" style={{ margin: 0 }}>
          Die Antwort gilt für die angekreuzten Buchungen.
        </p>
      )}
    </>
  );
}

/** Das Guthaben zeigt einen anderen Betrag als die Buchung: Zu bestätigen ist nur, was das Guthaben zeigt */
function NachGuthaben({ gruppe, darf, antworten: { busy, antworte }, beschriftung }: TeilProps) {
  const seiten = ([-1, 1, 0] as const).map((richtung) => ({ richtung, zeilen: gruppe.zeilen.filter((z) => Math.sign(z.unterschied ?? 0) === richtung) }));
  return seiten.map(({ richtung, zeilen }) => {
    const ids = zeilen.map((z) => z.id);
    if (ids.length === 0) return null;
    return (
      <div key={richtung} className="stack" style={{ gap: 12 }}>
        <KartenZeilen
          beschriftung={beschriftung}
          zeilen={zeilen.map((z) => ({ ...z, betrag: z.unterschied, darunter: z.genannt === null ? undefined : `genannt ${formatEuro(z.genannt)}` }))}
        />
        {darf && (
          <div className="actions" style={{ justifyContent: "flex-start" }}>
            {richtung !== 0 && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void antworte({ ids, richtung })}>
                Wie im Guthaben übernehmen: {richtungText(richtung)}
              </button>
            )}
            <Auslassen busy={busy} onClick={() => void antworte({ ids, richtung: 0 })} />
          </div>
        )}
      </div>
    );
  });
}

function VonHand({ gruppe, darf, antworten: { busy, antworte }, beschriftung }: TeilProps) {
  return (
    <>
      <KartenZeilen zeilen={gruppe.zeilen.map(ohneRichtung)} beschriftung={beschriftung} />
      <p className="small" style={{ margin: 0 }}>
        Trage sie am Konto von Hand ein und lass sie hier aus.
      </p>
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          <Auslassen busy={busy} onClick={() => void antworte({ ids: gruppe.zeilen.map((z) => z.id), richtung: 0 })} />
        </div>
      )}
    </>
  );
}

interface TeilProps {
  gruppe: Gruppe;
  darf: boolean;
  antworten: KartenAntworten;
  beschriftung: string;
}
const TEILE = { lesart: NachArt, art: NachArt, einzeln: Einzeln, guthaben: NachGuthaben, hand: VonHand };

export function WartendeBuchungen({ wartend, anbieter, darf, antworten, imSchritt }: Props) {
  const id = useId();
  const Titel = imSchritt ? "h3" : "h2";
  const anzahl = wartend.reduce((s, g) => s + g.anzahl, 0);
  return (
    <section className={imSchritt ? "stack" : "card stack"} aria-labelledby={id}>
      <Titel id={id} style={{ margin: 0 }}>
        {anbieter}: {anzahl === 1 ? "Eine Buchung wartet auf dich" : `${anzahl} Buchungen warten auf dich`}
      </Titel>
      {wartend.map((gruppe) => {
        const Teil = TEILE[gruppe.braucht];
        const schluessel = `${gruppe.braucht} ${gruppe.art}`;
        return (
          <div key={schluessel} className="stack" style={{ gap: 12 }}>
            <p style={{ margin: 0, overflowWrap: "anywhere" }}>{gruppe.grund}</p>
            <Teil key={gruppe.ids.join()} gruppe={gruppe} darf={darf} antworten={antworten} beschriftung={`Wartet: ${gruppe.grund}`} />
            {gruppe.anzahl > gruppe.zeilen.length && (
              <p className="small muted" style={{ margin: 0 }}>
                {gruppe.zeilen.length} von {gruppe.anzahl}; die übrigen folgen nach der Antwort.
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
