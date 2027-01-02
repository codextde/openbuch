import { type Cents, formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { brichKartenzahlungAbFn, entscheideKartenzahlungFn, pruefeKartenzahlungFn, starteKartenzahlungFn } from "../../server/functions/ladenkasse-karte.ts";
import { kassenfehler } from "./verbindung.ts";

type Antwort = Awaited<ReturnType<typeof pruefeKartenzahlungFn>>;
export type Kartenbeleg = NonNullable<Antwort["beleg"]>;

const NACHFRAGEN = 1500;
const OHNE_ANTWORT = "Lade die Seite neu, dann fragt die Kasse das Gerät, wie es ausging.";

interface Props {
  summe: Cents;
  geraet: string;
  /** Eine Zahlung, die schon läuft, etwa nach dem Neuladen der Seite */
  laufend: string | null;
  /** Wartet, bis der Server alle Zeilen kennt, und nennt den Verkauf */
  verkauf: () => Promise<string>;
  onFertig: (beleg: Kartenbeleg) => void;
  /** true, wenn es den Verkauf nicht mehr gibt und der Dialog zugeht */
  onFehler: (error: unknown) => boolean;
  onClose: () => void;
  /** Der Kassierer tippt den Betrag selbst in ein Gerät */
  onSelbst: () => void;
}

/** Schickt den Betrag ans Gerät und fragt nach, bis der Anbieter sagt, wie es ausging. Erst „bezahlt“ beendet den Verkauf */
function useKartenzahlung({ summe, laufend, verkauf, onFertig, onFehler }: Pick<Props, "summe" | "laufend" | "verkauf" | "onFertig" | "onFehler">) {
  const [id, setId] = useState(() => laufend ?? crypto.randomUUID());
  const [antwort, setAntwort] = useState<Antwort | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [starte, pruefe, brichAb, entscheide] = [
    useServerFn(starteKartenzahlungFn),
    useServerFn(pruefeKartenzahlungFn),
    useServerFn(brichKartenzahlungAbFn),
    useServerFn(entscheideKartenzahlungFn),
  ];
  const fertig = useRef(false);

  const nimm = (neu: Antwort) => {
    setFehler(null);
    setAntwort(neu);
    if (neu.beleg && !fertig.current) {
      fertig.current = true;
      onFertig(neu.beleg);
    }
  };
  const frage = async (anfrage: () => Promise<Antwort>) => {
    setBusy(true);
    try {
      nimm(await anfrage());
    } catch (error) {
      if (!onFehler(error)) setFehler(kassenfehler(error, OHNE_ANTWORT));
    } finally {
      setBusy(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Kennung; ein zweiter Lauf mit derselben belastet nichts
  useEffect(() => {
    void frage(async () => (id === laufend ? pruefe({ data: id }) : starte({ data: { id, vorgangId: await verkauf(), summe } })));
  }, [id]);

  const offen = antwort?.stand === "laeuft" || antwort?.stand === "unklar";
  // biome-ignore lint/correctness/useExhaustiveDependencies: eine Schleife je Zahlung; `nimm` und `pruefe` sind bei jedem Lauf dieselben
  useEffect(() => {
    if (!offen || busy) return;
    const ende = new AbortController();
    const frageNach = async () => {
      while (!ende.signal.aborted) {
        await new Promise((weiter) => setTimeout(weiter, NACHFRAGEN));
        if (ende.signal.aborted) return;
        await pruefe({ data: id }).then(
          (neu) => ende.signal.aborted || nimm(neu),
          (error: unknown) => setFehler(kassenfehler(error, OHNE_ANTWORT)),
        );
      }
    };
    void frageNach();
    return () => ende.abort();
  }, [id, offen, busy]);

  return {
    antwort,
    fehler,
    busy,
    nochmal: () => {
      setAntwort(null);
      setFehler(null);
      setId(crypto.randomUUID());
    },
    brichAb: () => frage(() => brichAb({ data: id })),
    entscheide: (bezahlt: boolean) => frage(() => entscheide({ data: { id, bezahlt } })),
  };
}

/** Der Kunde zahlt am verbundenen Gerät */
export function KarteAmGeraet(props: Props) {
  const { summe, geraet, onClose, onSelbst } = props;
  const { antwort, fehler, busy, nochmal, brichAb, entscheide } = useKartenzahlung(props);
  const [wollteAbbrechen, setWollteAbbrechen] = useState(false);
  const gescheitert = antwort?.stand === "gescheitert" || (antwort === null && fehler !== null);
  // Weiß es der Anbieter nicht, sieht der Kassierer am Gerät nach
  const nachsehen = antwort?.stand === "unklar" || (antwort?.stand === "laeuft" && wollteAbbrechen && !busy);
  const meldung = fehler ?? antwort?.hinweis;
  return (
    <FormDialog open title="Mit Karte bezahlen" onClose={gescheitert ? onClose : () => {}} gesperrt={!gescheitert}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (gescheitert) nochmal();
        }}
      >
        <div className="stack">
          <p className="lk-gross">{formatEuro(summe)}</p>
          {!gescheitert && !nachsehen && (
            <p role="status" aria-busy={true} className="lk-wartet">
              {antwort ? `Der Betrag steht am Gerät „${geraet}“. Der Kunde kann zahlen.` : `Der Betrag geht an das Gerät „${geraet}“ …`}
            </p>
          )}
          {meldung && (
            <p className={`banner ${gescheitert ? "banner-danger" : "banner-warn"}`} role={gescheitert ? "alert" : "status"}>
              {meldung}
            </p>
          )}
          {nachsehen && <p>Was zeigt das Gerät? Tippe nur auf „Bezahlt“, wenn es die Zahlung bestätigt hat.</p>}
        </div>
        {nachsehen ? (
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => void entscheide(false)}>
              Nicht bezahlt
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void entscheide(true)}>
              Bezahlt
            </button>
          </div>
        ) : gescheitert ? (
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>
              Zurück
            </button>
            <button type="button" className="btn" onClick={onSelbst}>
              Betrag selbst eintippen
            </button>
            <button type="submit" className="btn btn-primary">
              Noch einmal
            </button>
          </div>
        ) : (
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={busy || antwort === null}
              onClick={() => {
                setWollteAbbrechen(true);
                void brichAb();
              }}
            >
              {busy && wollteAbbrechen ? "Wird abgebrochen …" : "Abbrechen"}
            </button>
          </div>
        )}
      </form>
    </FormDialog>
  );
}
