import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { errorMessage } from "../../lib/format.ts";
import { raeumeAblage, reiheAufDemGeraet } from "./ablage.ts";
import { Durchsicht } from "./Durchsicht.tsx";
import { kannAufbewahren, ohneNetz, schalteOhneNetz } from "./einstellung.ts";
import { type Ecken, GANZES_BILD } from "./geometrie.ts";
import { Kamera } from "./Kamera.tsx";
import { OhneNetzSchalter } from "./OhneNetz.tsx";
import { Scans } from "./Scans.tsx";
import { type Blatt, useSeiten } from "./use-seiten.ts";
import { useVersand } from "./use-versand.ts";
import { alsPdf, fotografiere, oeffneFoto } from "./verarbeiten.ts";
import { Zuschnitt } from "./Zuschnitt.tsx";

type Ansicht = { art: "kamera" } | { art: "durchsicht"; start: number } | { art: "zuschnitt"; id: string; neu: boolean } | { art: "scans" };

const HOECHSTENS_SEITEN = 40;

/** Kennung ohne `crypto.randomUUID`, das es nur mit HTTPS gibt */
function neueKennung(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** Nach der Uhr des Geräts: „Scan 2026-05-04 12.30.pdf“ */
function dateiname(jetzt: Date): string {
  const ortszeit = new Date(jetzt.getTime() - jetzt.getTimezoneOffset() * 60_000).toISOString();
  return `Scan ${ortszeit.slice(0, 10)} ${ortszeit.slice(11, 16).replace(":", ".")}.pdf`;
}

interface Props {
  konto: string;
  /** Die Seite kommt vom Gerät, weil der Server nicht antwortet */
  offline?: boolean;
  /** Auf der Seite vom Gerät: Der Server antwortet wieder */
  erreichbar?: boolean;
  /** Öffnet mit der Liste statt mit der Kamera */
  mitListe?: boolean;
  onSchliessen: () => void;
}

/** Belege scannen: Kamera, Zuschnitt, Durchsicht, Hochladen. Läuft in der App und, vom Gerät geladen, ohne Netz. */
export function Scanner({ konto, offline = false, erreichbar = !offline, mitListe = false, onSchliessen }: Props) {
  const [geraet, setGeraet] = useState(() => ohneNetz()?.konto === konto);
  const [ansicht, setAnsicht] = useState<Ansicht>(mitListe ? { art: "scans" } : { art: "kamera" });
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fortgesetzt, setFortgesetzt] = useState(false);
  const [verlassen, setVerlassen] = useState(false);
  const [nurFenster, setNurFenster] = useState(false);
  const speicherfehler = useCallback(
    () => setFehler("Der Speicher dieses Browsers nimmt nichts mehr auf. Lass die Seite offen, bis der Beleg hochgeladen ist."),
    [],
  );
  const { seiten, geladen, ...blaetter } = useSeiten(konto, geraet, speicherfehler);
  const versand = useVersand(konto, geraet);

  // Ein angefangener Beleg geht vor: Sonst gerieten seine Seiten unbemerkt in den nächsten
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur einmal, wenn die Ablage gelesen ist
  useEffect(() => {
    if (geladen && blaetter.vorhanden()) {
      setFortgesetzt(true);
      setAnsicht({ art: "durchsicht", start: 0 });
    }
  }, [geladen]);

  const ungesichert = nurFenster || (!geraet && seiten.length > 0);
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
        { id: neueKennung(), konto, name: dateiname(jetzt), erstellt: jetzt.getTime(), seiten: seiten.length, groesse: datei.byteLength },
        datei,
      );
      if (geraet && !aufDemGeraet) speicherfehler();
      blaetter.vergessen();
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
      if (an) {
        await schalteOhneNetz(konto);
        await versand.aufsGeraet();
        await blaetter.aufsGeraet();
      } else {
        const warten = (await reiheAufDemGeraet.wartende()).length > 0;
        if (warten) throw new Error("Auf diesem Gerät warten noch Belege. Lade sie erst hoch, dann lässt es sich ausschalten.");
        await schalteOhneNetz(null);
        await raeumeAblage();
      }
      setGeraet(an);
    } catch (error) {
      if (an) await schalteOhneNetz(null).catch(() => {});
      setFehler(errorMessage(error));
    }
  }

  const schliessen = () => (ungesichert ? setVerlassen(true) : onSchliessen());

  return (
    <>
      {ansicht.art === "kamera" && (
        <Kamera
          seiten={seiten.length}
          letzte={seiten.at(-1)?.bild}
          beschaeftigt={beschaeftigt}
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
          aufbewahrt={!nurFenster}
          ohneNetz={!erreichbar}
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
                  <a className="btn btn-sm" href="/belege">
                    Öffnen
                  </a>
                </div>
              )}
              {!offline && <OhneNetzSchalter an={geraet} moeglich={kannAufbewahren()} onAendern={schalte} />}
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
