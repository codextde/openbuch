import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { errorMessage } from "../../lib/format.ts";
import { meldeFoto } from "../handy/sperre.ts";
import { Durchsicht } from "./Durchsicht.tsx";
import { type Besitzer, istAn, kannAufbewahren, schalteOhneNetz } from "./einstellung.ts";
import { type Ecken, GANZES_BILD } from "./geometrie.ts";
import { Kamera } from "./Kamera.tsx";
import { neueKennung } from "./kennung.ts";
import { OhneNetzSchalter } from "./OhneNetz.tsx";
import { Scans } from "./Scans.tsx";
import { type Blatt, useSeiten } from "./use-seiten.ts";
import { useVersand } from "./use-versand.ts";
import { schalteGeraet } from "./umschalten.ts";
import { alsPdf, fotografiere, oeffneFoto } from "./verarbeiten.ts";
import { Zuschnitt } from "./Zuschnitt.tsx";

type Ansicht = { art: "kamera" } | { art: "durchsicht"; start: number } | { art: "zuschnitt"; id: string; neu: boolean } | { art: "scans" };

const HOECHSTENS_SEITEN = 40;

/** Nach der Uhr des Geräts: „Scan 2026-05-04 12.30.pdf“ */
function dateiname(jetzt: Date): string {
  const ortszeit = new Date(jetzt.getTime() - jetzt.getTimezoneOffset() * 60_000).toISOString();
  return `Scan ${ortszeit.slice(0, 10)} ${ortszeit.slice(11, 16).replace(":", ".")}.pdf`;
}

interface Props {
  /** Zugang und Firma, denen alles gehört, was hier aufgenommen wird */
  wer: Besitzer;
  /** Die Seite kommt vom Gerät, weil der Server nicht antwortet */
  offline?: boolean;
  /** Auf der Seite vom Gerät: Der Server antwortet wieder */
  erreichbar?: boolean;
  /** Niemand ist angemeldet oder die App-Sperre ist zu: Neues geht, was wartet, ist nur gezählt */
  gesperrt?: boolean;
  /** Öffnet mit der Liste statt mit der Kamera */
  mitListe?: boolean;
  onSchliessen: () => void;
}

/** Belege scannen: Kamera, Zuschnitt, Durchsicht, Hochladen. Läuft in der App und, vom Gerät geladen, ohne Netz. */
export function Scanner({ wer, offline = false, erreichbar = !offline, gesperrt = false, mitListe = false, onSchliessen }: Props) {
  const [geraet, setGeraet] = useState(() => istAn(wer));
  const [ansicht, setAnsicht] = useState<Ansicht>(mitListe ? { art: "scans" } : { art: "kamera" });
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fortgesetzt, setFortgesetzt] = useState(false);
  const [verlassen, setVerlassen] = useState(false);
  const [nurFenster, setNurFenster] = useState(false);
  const [voll, setVoll] = useState(false);
  const speicherfehler = useCallback(() => {
    setVoll(true);
    setFehler("Der Speicher dieses Browsers nimmt nichts mehr auf. Lass die Seite offen, bis der Beleg hochgeladen ist.");
  }, []);
  const { seiten, geladen, ...blaetter } = useSeiten(wer, geraet, gesperrt, speicherfehler);
  const versand = useVersand(wer, geraet);

  // Ein angefangener Beleg geht vor: Sonst gerieten seine Seiten unbemerkt in den nächsten
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur einmal, wenn die Ablage gelesen ist
  useEffect(() => {
    if (geladen && blaetter.vorhanden()) {
      setFortgesetzt(true);
      setAnsicht({ art: "durchsicht", start: 0 });
    }
  }, [geladen]);

  // Ein anderes Fenster hat ausgeschaltet; das geht nur, solange hier nichts auf dem Gerät liegt
  // biome-ignore lint/correctness/useExhaustiveDependencies: Jede Seite bringt ein neues Objekt für denselben Zugang mit
  useEffect(() => {
    const nachsehen = () => !istAn(wer) && setGeraet(false);
    addEventListener("storage", nachsehen);
    return () => removeEventListener("storage", nachsehen);
  }, [wer.konto, wer.firma.nr]);

  const ungesichert = nurFenster || ((!geraet || voll) && seiten.length > 0);
  useEffect(() => {
    if (!ungesichert) return;
    const warnen = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warnen);
    return () => removeEventListener("beforeunload", warnen);
  }, [ungesichert]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: nach jeder Änderung der Reihe neu fragen
  useEffect(() => void versand.nurImFenster().then(setNurFenster), [versand.wartend]);

  function aufnehmen(foto: Blob, ecken: Ecken | null): string {
    const id = neueKennung();
    meldeFoto();
    blaetter.hinzufuegen({ id, foto, ecken: ecken ?? GANZES_BILD, drehung: 0, filter: seiten.at(-1)?.filter ?? "farbe" });
    return id;
  }

  async function vonKamera(foto: Blob, ecken: Ecken | null) {
    if (seiten.length >= HOECHSTENS_SEITEN) return setAnsicht({ art: "durchsicht", start: seiten.length - 1 });
    const id = aufnehmen(foto, ecken);
    // Kein Blatt erkannt: gleich die Ecken zeigen, sonst fällt der Tisch am Rand erst später auf
    if (!ecken) setAnsicht({ art: "zuschnitt", id, neu: true });
  }

  async function ausDateien(dateien: File[]) {
    setBeschaeftigt(true);
    setFehler(null);
    try {
      for (const datei of dateien.slice(0, HOECHSTENS_SEITEN - seiten.length)) {
        const bild = await oeffneFoto(datei);
        const { foto, ecken } = await fotografiere(bild).finally(() => bild.close());
        aufnehmen(foto, ecken);
      }
    } catch (error) {
      setFehler(errorMessage(error));
    } finally {
      setBeschaeftigt(false);
      if (blaetter.vorhanden()) setAnsicht({ art: "durchsicht", start: seiten.length });
    }
  }

  async function hochladen() {
    setBeschaeftigt(true);
    setFehler(null);
    try {
      await blaetter.gespeichert();
      const jetzt = new Date();
      const datei = await alsPdf(seiten, jetzt);
      const { aufDemGeraet } = await versand.einreihen(
        { id: neueKennung(), ...wer, name: dateiname(jetzt), erstellt: jetzt.getTime(), seiten: seiten.length, groesse: datei.byteLength },
        datei,
        blaetter.beleg(),
      );
      if (geraet && !aufDemGeraet) speicherfehler();
      blaetter.vergessen();
      setVoll(false);
      setFortgesetzt(false);
      setAnsicht({ art: "scans" });
    } catch (error) {
      setFehler(errorMessage(error));
    } finally {
      setBeschaeftigt(false);
    }
  }

  async function schalte(an: boolean) {
    setFehler(null);
    try {
      await schalteGeraet(wer, an, blaetter.beleg());
    } catch (error) {
      if (an) await schalteOhneNetz(wer, false).catch(() => {});
      return setFehler(errorMessage(error));
    }
    // Ab jetzt kann schon etwas auf dem Gerät liegen: Scheitert der Rest, bleibt es eingeschaltet, sonst fehlte es in der Liste
    if (an) await versand.aufsGeraet().then(blaetter.aufsGeraet).catch(speicherfehler);
    setGeraet(an);
  }

  const schliessen = () => (ungesichert ? setVerlassen(true) : onSchliessen());

  return (
    <>
      {ansicht.art === "kamera" && (
        <Kamera
          seiten={seiten.length}
          letzte={seiten.at(-1)?.bild}
          // Erst wenn feststeht, ob hier ein angefangener Beleg weitergeht
          beschaeftigt={beschaeftigt || !geladen}
          onFoto={vonKamera}
          onDateien={(dateien) => void ausDateien(dateien)}
          onWeiter={() => setAnsicht({ art: "durchsicht", start: seiten.length - 1 })}
          onSchliessen={schliessen}
        />
      )}
      {ansicht.art === "durchsicht" && seiten.length > 0 && (
        <Durchsicht
          seiten={seiten}
          start={ansicht.start}
          fortgesetzt={fortgesetzt}
          beschaeftigt={beschaeftigt}
          fehler={fehler}
          onAendern={blaetter.aendern}
          onOrdnen={blaetter.ordnen}
          onZuschneiden={(id) => setAnsicht({ art: "zuschnitt", id, neu: false })}
          onKamera={() => setAnsicht({ art: "kamera" })}
          onHochladen={() => void hochladen()}
        />
      )}
      {ansicht.art === "zuschnitt" && (
        <Zuschneiden
          seite={seiten.find((s) => s.id === ansicht.id)}
          onFertig={(ecken) => {
            blaetter.aendern(ansicht.id, { ecken });
            setAnsicht({ art: "durchsicht", start: seiten.findIndex((s) => s.id === ansicht.id) });
          }}
          onAbbrechen={() => {
            if (ansicht.neu) blaetter.ordnen(seiten.filter((s) => s.id !== ansicht.id));
            setAnsicht(ansicht.neu ? { art: "kamera" } : { art: "durchsicht", start: seiten.findIndex((s) => s.id === ansicht.id) });
          }}
        />
      )}
      {ansicht.art === "scans" && (
        <Scans
          versand={versand}
          pfad={wer.firma.pfad}
          aufbewahrt={!nurFenster}
          ohneNetz={!erreichbar}
          gesperrt={gesperrt}
          onKamera={() => setAnsicht({ art: "kamera" })}
          onSchliessen={schliessen}
          schalter={
            <>
              {fehler && (
                <p className="banner banner-danger" role="alert">
                  {fehler}
                </p>
              )}
              {offline && erreichbar && (
                <div className="banner banner-info banner-aktion">
                  <span>OpenBuch ist wieder erreichbar.</span>
                  <a className="btn btn-sm" href={`${wer.firma.pfad}/belege`}>
                    Öffnen
                  </a>
                </div>
              )}
              {!offline && <OhneNetzSchalter an={geraet} moeglich={kannAufbewahren()} getrennt={versand.halt === "netz"} onAendern={schalte} />}
            </>
          }
        />
      )}
      <ConfirmDialog open={verlassen} title="Scanner schließen?" confirmLabel="Schließen" danger onConfirm={onSchliessen} onClose={() => setVerlassen(false)}>
        <p>{nurFenster ? "Noch nicht alle Belege sind hochgeladen." : "Der angefangene Beleg ist noch nicht hochgeladen."} Beim Schließen geht er verloren.</p>
      </ConfirmDialog>
    </>
  );
}

function Zuschneiden({ seite, ...rest }: { seite: Blatt | undefined; onFertig: (ecken: Ecken) => void; onAbbrechen: () => void }) {
  return seite ? <Zuschnitt foto={seite.foto} ecken={seite.ecken} {...rest} /> : null;
}
