import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { type Offen, type Schritt, SchrittForm } from "../../components/FintsSchritt.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { eigenenZugangLoeschenFn, setAuszugabruf } from "../../server/functions/bankzugang.ts";
import type { Bankzugang as Daten } from "../../server/modules/bank/index.ts";
import { monatText } from "./FehlendeAuszuege.tsx";
import { EigenerZugangForm } from "./EigenerZugangForm.tsx";

const betrag = (cents: number | null | undefined) => (cents === null || cents === undefined ? "–" : formatEuro(cents));

type Auftragsarten = NonNullable<Daten["konten"][number]["arten"]>;

const AUFTRAGSARTEN: Partial<Record<Auftragsarten[number], string>> = {
  ueberweisung: "Überweisungen",
  termin: "mit Termin",
  echtzeit: "in Echtzeit",
  sammler: "Sammelaufträge",
  dauerauftrag: "Daueraufträge",
};

/** Was die Bank über FinTS an Zahlungen annimmt; senden lässt es sich unter „Überweisungen“ */
function artenText(arten: Auftragsarten): string {
  const namen = arten.flatMap((a) => AUFTRAGSARTEN[a] ?? []);
  return namen.length === 0 ? "Nimmt über FinTS keine Überweisungen an" : `Nimmt über FinTS an: ${namen.join(", ")}`;
}

/**
 * „Stand und Zugang“ unter Einstellungen › Bank: was die Bank neben den Umsätzen nennt, elektronische Kontoauszüge, PIN und
 * eigener Zugang je FinTS-Verbindung, dazu Hilfe zum letzten Fehler. Ohne verbundene Bank steht hier nichts.
 */
export function Bankzugang({ daten }: { daten: Daten }) {
  if (daten.konten.length === 0 && daten.fints.length === 0) return null;
  return (
    <section className="card" aria-labelledby="bankzugang">
      <h2 id="bankzugang" style={{ margin: 0 }}>
        Stand und Zugang
      </h2>
      {daten.fehler.map((f) => (
        <Fehlerhilfe key={f.verbindung + f.meldung} fehler={f} />
      ))}
      {daten.konten.length > 0 && <Staende konten={daten.konten} />}
      {daten.fints.map((v) => (
        <Zugang key={v.id} verbindung={v} />
      ))}
    </section>
  );
}

function Fehlerhilfe({ fehler: { verbindung, hilfe, schonGesehen } }: { fehler: Daten["fehler"][number] }) {
  return (
    <div className="banner banner-warn">
      <strong>{verbindung}:</strong> {hilfe.ursache} {hilfe.schritt}
      {schonGesehen &&
        ` Das gab es bei dieser Bank schon am ${formatDate(schonGesehen.fehlerAm)}, ab ${formatDate(schonGesehen.wiederAm)} ging der Abruf wieder.`}
    </div>
  );
}

function Staende({ konten }: { konten: Daten["konten"] }) {
  const router = useRouter();
  const setzen = useServerFn(setAuszugabruf);
  const { busy, notice, run } = useAction();
  const mitAuszuegen = konten.filter((k) => k.auszuege);
  return (
    <>
      <div className="table">
        <div className="table-row head bankstand-cols">
          <div>Konto</div>
          <div className="num">Gebucht</div>
          <div className="num">Vorgemerkt</div>
          <div className="num">Verfügbar</div>
        </div>
        {konten.map(({ id, name, stand, arten }) => (
          <div key={id} className="table-row bankstand-cols">
            <div className="bankstand-konto">
              <Link to="/bank" search={{ konto: id }}>
                {name}
              </Link>
              <span className="small muted">
                {stand ? `Stand ${formatDate(stand.tag)}` : "Die Bank hat noch keinen Stand genannt"}
                {stand?.kreditlinie ? ` · Kreditlinie ${formatEuro(stand.kreditlinie)}` : ""}
              </span>
              {arten && <span className="small muted">{artenText(arten)}</span>}
            </div>
            <div className="num" data-label="Gebucht">
              {betrag(stand?.gebucht)}
            </div>
            <div className="num" data-label="Vorgemerkt">
              {betrag(stand?.vorgemerkt)}
            </div>
            <div className="num" data-label="Verfügbar">
              {betrag(stand?.verfuegbar)}
            </div>
          </div>
        ))}
      </div>
      {mitAuszuegen.length > 0 && (
        <fieldset className="bankauszuege">
          <legend className="small">Kontoauszüge (PDF) jeden Monat über FinTS holen</legend>
          {mitAuszuegen.map((k) => (
            <div key={k.id} className="checkbox-hinted">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={k.auszuege!.aktiv}
                  disabled={busy}
                  onChange={(e) => {
                    const aktiv = e.target.checked;
                    void run(async () => {
                      await setzen({ data: { bankAccountId: k.id, aktiv } });
                      await router.invalidate();
                    });
                  }}
                />
                {k.name}
              </label>
              <AuszugHinweis konto={k} />
            </div>
          ))}
        </fieldset>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}

function AuszugHinweis({ konto: { id, auszuege, fehlendeMonate } }: { konto: Daten["konten"][number] }) {
  if (!auszuege?.aktiv) return null;
  const fehlen = fehlendeMonate.map((m) => monatText(m));
  return (
    <span className="field-hint">
      {auszuege.meldung ||
        (fehlen.length > 0 ? `Es fehlen: ${new Intl.ListFormat("de").format(fehlen.slice(-6))}.` : "Neue Auszüge legt der nächste Abruf als Entwurf ab.")}{" "}
      <Link to="/bank/auszuege" search={{ konto: id }}>
        Kontoauszüge
      </Link>
    </span>
  );
}

function Zugang({ verbindung: v }: { verbindung: Daten["fints"][number] }) {
  const router = useRouter();
  const loeschen = useServerFn(eigenenZugangLoeschenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const [schritt, setSchritt] = useState<Offen | null>(null);
  const zu = () => {
    setSchritt(null);
    setOffen(false);
  };
  async function ergebnis(s: Schritt) {
    if (s.art !== "fertig") return setSchritt(s);
    await router.invalidate({ sync: true });
    zu();
    setNotice({ tone: s.ok ? "ok" : "danger", text: s.meldung });
  }
  return (
    <div className="bankzugang-zeile">
      <div>
        <strong>{v.name}</strong> <span className="small muted">FinTS</span>
        <div className="small muted">
          {v.eigenerLogin
            ? `Du rufst mit deinem eigenen Zugang ${v.eigenerLogin} ab und tippst die PIN jedes Mal ein.`
            : v.pinGespeichert
              ? "PIN verschlüsselt gespeichert, Abruf täglich. Ändern über „Zugang ändern“ am Konto."
              : "PIN nicht gespeichert: kein täglicher Abruf, „Jetzt abrufen“ fragt nach ihr."}
        </div>
      </div>
      {v.eigenerLogin ? (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await loeschen({ data: v.id });
              await router.invalidate();
            }, "Eigener Zugang entfernt.")
          }
        >
          Eigenen Zugang entfernen
        </button>
      ) : (
        <button type="button" className="btn btn-sm" onClick={() => setOffen(true)}>
          Eigenen Zugang nutzen …
        </button>
      )}
      <NoticeBanner notice={notice} />
      <FormDialog open={offen} title={`Eigener Zugang zu ${v.name}`} onClose={zu}>
        {schritt ? (
          <SchrittForm key={schritt.vorgang} schritt={schritt} onSchritt={ergebnis} onAbbrechen={zu} />
        ) : (
          <EigenerZugangForm verbindungId={v.id} onSchritt={ergebnis} onAbbrechen={zu} />
        )}
      </FormDialog>
    </div>
  );
}
