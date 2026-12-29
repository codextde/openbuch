import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { seitenbildUrl } from "../../lib/belegseiten.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getSeitenVorlage, speichereSeiten } from "../../server/functions/openbuch-beleg-dateien.ts";
import { type Blatt, drehen, einsetzenVor, type Ordnung, platzVon, trennenAb, verbinden, verschieben, weglassen, zurueckholen } from "./seiten-ordnung.ts";

type Vorlage = NonNullable<Awaited<ReturnType<typeof getSeitenVorlage>>["vorlage"]>;

const anfang = (vorlage: Vorlage): Ordnung => ({
  gruppen: [
    vorlage.quellen.flatMap(({ id, seiten }) =>
      Array.from({ length: seiten }, (_, i): Blatt => ({ key: `${id}-${i + 1}`, quelle: id, seite: i + 1, drehung: 0 })),
    ),
  ],
  weg: [],
});

/** Vorschaubild einer Seite; Fotos kommen als ganze Datei, HEIC wandelt der Server um */
function bildAdresse(belegId: string, art: "pdf" | "bild", { quelle, seite }: Blatt): string {
  const eigene = quelle === "beleg";
  if (art === "pdf") return eigene ? seitenbildUrl(belegId, seite, 600) : seitenbildUrl(quelle, seite, 600, "belegdatei");
  return eigene ? `/api/belegdatei/${belegId}?art=beleg&bild` : `/api/belegdatei/${quelle}?bild`;
}

/** Nach dem Verschieben bleibt der Fokus auf demselben Knopf: Die Seite steht dann an einer anderen Stelle im Dokument */
function useFokusNachUmbau(ordnung: Ordnung) {
  const ziel = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: läuft nach jeder neuen Ordnung
  useEffect(() => {
    if (!ziel.current) return;
    document.querySelector<HTMLElement>(`[data-seite="${CSS.escape(ziel.current)}"]`)?.focus();
    ziel.current = null;
  }, [ordnung]);
  return (key: string, aktion: string) => {
    ziel.current = `${key}:${aktion}`;
  };
}

/** Seiten eines Belegs ordnen, drehen, weglassen und auf mehrere Belege verteilen */
export function SeitenEditor({ belegId, vorlage }: { belegId: string; vorlage: Vorlage }) {
  const navigate = useNavigate();
  const speichern = useServerFn(speichereSeiten);
  const { busy, notice, run } = useAction();
  const [start] = useState(() => anfang(vorlage));
  const [ordnung, setOrdnung] = useState(start);
  const [frage, setFrage] = useState(false);
  const { gruppen, weg } = ordnung;
  const geaendert = ordnung !== start;
  const neue = gruppen.length - 1;

  function sichern() {
    void run(async () => {
      const daten = gruppen.map((gruppe) => gruppe.map(({ quelle, seite, drehung }) => ({ quelle, seite, drehung })));
      await speichern({ data: { id: belegId, version: vorlage.version, gruppen: daten } });
      if (neue > 0) await navigate({ to: "/belege", search: { status: "pruefen" }, ignoreBlocker: true });
      else await navigate({ to: "/belege/$id", params: { id: belegId }, ignoreBlocker: true });
    });
  }

  return (
    <>
      <VerlassenNachfragen geaendert={geaendert && !busy} />
      <NoticeBanner notice={notice} />
      <SeitenGruppen belegId={belegId} vorlage={vorlage} ordnung={ordnung} setOrdnung={setOrdnung} busy={busy} />
      <div className="actions">
        <Link to="/belege/$id" params={{ id: belegId }} className="btn">
          Abbrechen
        </Link>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !geaendert}
          onClick={() => (neue > 0 || weg.length > 0 ? setFrage(true) : sichern())}
        >
          {busy ? "Speichert …" : "Speichern"}
        </button>
      </div>
      <ConfirmDialog
        open={frage}
        title={neue > 0 ? `Auf ${gruppen.length} Belege verteilen?` : "Seiten weglassen?"}
        confirmLabel={neue > 0 ? "Verteilen" : "Speichern"}
        onConfirm={sichern}
        onClose={() => setFrage(false)}
      >
        {neue > 0 && (
          <p>Die Angaben bleiben am ersten Beleg. {neue === 1 ? "Der neue Beleg steht" : `Die ${neue} neuen Belege stehen`} danach unter „Zu prüfen“.</p>
        )}
        <p>
          {weg.length > 0 && (weg.length === 1 ? "Eine Seite fehlt dann im Beleg. " : `${weg.length} Seiten fehlen dann im Beleg. `)}
          Die hochgeladenen Dateien bleiben als Original gespeichert.
        </p>
      </ConfirmDialog>
    </>
  );
}

function SeitenGruppen({
  belegId,
  vorlage,
  ordnung,
  setOrdnung,
  busy,
}: {
  belegId: string;
  vorlage: Vorlage;
  ordnung: Ordnung;
  setOrdnung: Dispatch<SetStateAction<Ordnung>>;
  busy: boolean;
}) {
  const [ansage, setAnsage] = useState("");
  const gezogen = useRef<string | null>(null);
  const merkeFokus = useFokusNachUmbau(ordnung);
  const { gruppen, weg } = ordnung;
  const quelleVon = (blatt: Blatt) => vorlage.quellen.find((q) => q.id === blatt.quelle)!;
  const nameVon = (blatt: Blatt) => (quelleVon(blatt).seiten === 1 ? quelleVon(blatt).name : `Seite ${blatt.seite} von ${quelleVon(blatt).name}`);
  const bildVon = (blatt: Blatt) => bildAdresse(belegId, quelleVon(blatt).art, blatt);

  function schieben(blatt: Blatt, richtung: -1 | 1) {
    const neu = verschieben(ordnung, blatt.key, richtung);
    const platz = platzVon(neu.gruppen, blatt.key)!;
    merkeFokus(blatt.key, richtung < 0 ? "vor" : "zurueck");
    setAnsage(`${nameVon(blatt)} ist jetzt an Stelle ${platz.stelle + 1}${neu.gruppen.length > 1 ? ` in Beleg ${platz.gruppe + 1}` : ""}.`);
    setOrdnung(neu);
  }

  return (
    <fieldset className="stack fieldset-plain" disabled={busy}>
      <p className="visually-hidden" role="status">
        {ansage}
      </p>
      {gruppen.map((gruppe, g) => (
        <section key={gruppe[0]!.key} className="card" aria-label={`Beleg ${g + 1}`}>
          {gruppen.length > 1 && (
            <div className="seiten-kopf">
              <h2>{g === 0 ? "Dieser Beleg" : `Neuer Beleg ${g}`}</h2>
              {g > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => setOrdnung(verbinden(ordnung, g))}>
                  Mit dem Beleg davor verbinden
                </button>
              )}
            </div>
          )}
          <ol className="seiten-raster">
            {gruppe.map((blatt, i) => (
              <li
                key={blatt.key}
                draggable={!busy}
                onDragStart={() => {
                  gezogen.current = blatt.key;
                }}
                onDragOver={(event) => gezogen.current && event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (gezogen.current) setOrdnung(einsetzenVor(ordnung, gezogen.current, blatt.key));
                  gezogen.current = null;
                }}
              >
                <Seitenbild src={bildVon(blatt)} name={nameVon(blatt)} drehung={blatt.drehung} />
                <span className="small seiten-name">{nameVon(blatt)}</span>
                <div className="seiten-knoepfe">
                  <Knopf
                    name="vor"
                    blatt={blatt}
                    icon="chevron-left"
                    text={`${nameVon(blatt)} nach vorn`}
                    aus={g === 0 && i === 0}
                    onClick={() => schieben(blatt, -1)}
                  />
                  <Knopf
                    name="zurueck"
                    blatt={blatt}
                    icon="chevron-right"
                    text={`${nameVon(blatt)} nach hinten`}
                    aus={g === gruppen.length - 1 && i === gruppe.length - 1}
                    onClick={() => schieben(blatt, 1)}
                  />
                  <Knopf name="drehen" blatt={blatt} icon="rotate" text={`${nameVon(blatt)} drehen`} onClick={() => setOrdnung(drehen(ordnung, blatt.key))} />
                  <Knopf
                    name="weg"
                    blatt={blatt}
                    icon="trash"
                    text={`${nameVon(blatt)} weglassen`}
                    aus={gruppen.flat().length === 1}
                    onClick={() => setOrdnung(weglassen(ordnung, blatt.key))}
                  />
                </div>
                {i > 0 && (
                  <button type="button" className="link-button small" onClick={() => setOrdnung(trennenAb(ordnung, blatt.key))}>
                    Ab hier neuer Beleg
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
      {weg.length > 0 && (
        <section className="card" aria-labelledby="seiten-weg">
          <h2 id="seiten-weg">Weggelassen</h2>
          <ol className="seiten-raster seiten-raster-weg">
            {weg.map((blatt) => (
              <li key={blatt.key}>
                <Seitenbild src={bildVon(blatt)} name={nameVon(blatt)} drehung={blatt.drehung} />
                <span className="small seiten-name">{nameVon(blatt)}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setOrdnung(zurueckholen(ordnung, blatt.key))}
                  aria-label={`${nameVon(blatt)} zurückholen`}
                >
                  Zurückholen
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </fieldset>
  );
}

function Seitenbild({ src, name, drehung }: { src: string; name: string; drehung: number }) {
  return (
    <span className="seiten-bild">
      <img src={src} alt={name} loading="lazy" draggable={false} style={{ rotate: `${drehung}deg` }} />
    </span>
  );
}

function Knopf({
  name,
  blatt,
  icon,
  text,
  aus = false,
  onClick,
}: {
  name: string;
  blatt: Blatt;
  icon: IconName;
  text: string;
  aus?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon btn-sm"
      data-seite={`${blatt.key}:${name}`}
      aria-label={text}
      title={text}
      disabled={aus}
      onClick={onClick}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}
