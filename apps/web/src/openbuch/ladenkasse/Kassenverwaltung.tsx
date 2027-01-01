import { datumDeutsch } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { nimmKasseAusserBetriebFn, sichereTseFn, wechsleTseFn } from "../../server/functions/ladenkasse-einrichten.ts";
import { Kartengeraet } from "./Kartengeraet.tsx";
import { type Kasse, KasseFormular } from "./KasseFormular.tsx";
import { PinFeld, pinFehler } from "./PinFeld.tsx";
import type { Tse } from "./TseEinrichten.tsx";
import { TseWahl } from "./TseWahl.tsx";

type Offen = { art: "neu" } | { art: "aendern" | "karte" | "wechsel" | "ende"; kasse: Kasse } | null;

/** Ein kurzes Formular im Dialog: speichern, neu laden, schließen */
function Kurzformular({
  titel,
  aktion,
  gefahr = false,
  arbeit,
  pruefe,
  onClose,
  children,
}: {
  titel: string;
  aktion: string;
  gefahr?: boolean;
  arbeit: () => Promise<unknown>;
  pruefe: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefe() || !(await run(arbeit))) return;
    await router.invalidate();
    onClose();
  };
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form noValidate onSubmit={absenden}>
        <fieldset className="fieldset-plain stack" disabled={busy}>
          {children}
          <NoticeBanner notice={notice} />
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className={`btn ${gefahr ? "btn-destructive" : "btn-primary"}`} disabled={busy}>
            {busy ? "Einen Moment …" : aktion}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function TseWechseln({ kasse, tsen, onClose }: { kasse: Kasse; tsen: readonly Tse[]; onClose: () => void }) {
  const wechsle = useServerFn(wechsleTseFn);
  const [tseId, setTseId] = useState(tsen[0]!.id);
  const [adminPin, setAdminPin] = useState("");
  const mitPin = tsen.find((t) => t.id === tseId)?.art === "epson";
  const pruefung = useSubmitCheck({ adminPin: mitPin ? pinFehler(adminPin) : null });
  return (
    <Kurzformular
      titel={`TSE von ${kasse.name} wechseln`}
      aktion="Wechseln"
      arbeit={() => wechsle({ data: { id: kasse.id, tseId, adminPin: mitPin ? adminPin : "" } })}
      pruefe={pruefung.check}
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>Ab dem nächsten Kassentag signiert die neue TSE. Die Belege der alten bleiben, wie sie sind.</p>
      <Field label="Neue TSE">
        {(feld) => <Select {...feld} value={tseId} onChange={setTseId} options={tsen.map((t) => ({ value: t.id, label: t.name }))} />}
      </Field>
      {mitPin && <PinFeld wert={adminPin} onChange={setAdminPin} error={pruefung.error("adminPin")} />}
    </Kurzformular>
  );
}

function AusserBetrieb({ kasse, onClose }: { kasse: Kasse; onClose: () => void }) {
  const beende = useServerFn(nimmKasseAusserBetriebFn);
  const [grund, setGrund] = useState("");
  const pruefung = useSubmitCheck({ grund: grund.trim().length < 3 ? "Schreib kurz dazu, warum." : null });
  return (
    <Kurzformular
      titel={`${kasse.name} außer Betrieb nehmen`}
      aktion="Außer Betrieb nehmen"
      gefahr
      arbeit={() => beende({ data: { id: kasse.id, grund } })}
      pruefe={pruefung.check}
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>
        Mit dieser Kasse verkauft danach niemand mehr, und das lässt sich nicht zurücknehmen. Ihre Belege und Abschlüsse bleiben.
        {!kasse.test && " Auch das meldest du innerhalb eines Monats beim Finanzamt."}
      </p>
      <Field label="Grund" error={pruefung.error("grund")}>
        {(feld) => <input {...feld} type="text" maxLength={200} required value={grund} onChange={(e) => setGrund(e.target.value)} />}
      </Field>
    </Kurzformular>
  );
}

export function Kassenliste({ kassen, tsen }: { kassen: readonly Kasse[]; tsen: readonly Tse[] }) {
  const [offen, setOffen] = useState<Offen>(null);
  const bereit = tsen.filter((t) => t.stand === "bereit");
  const schliesse = () => setOffen(null);
  const andere = (kasse: Kasse) => bereit.filter((t) => t.id !== kasse.tseId && (t.umgebung !== "echt") === kasse.test);
  return (
    <section className="card stack" aria-labelledby="lk-kassen">
      <h2 id="lk-kassen" style={{ margin: 0 }}>
        Kassen
      </h2>
      <ul className="lk-liste">
        {kassen.map((kasse) => (
          <li key={kasse.id}>
            <div>
              <strong>{kasse.test ? `${kasse.name} (Testkasse)` : kasse.name}</strong>
              <span className="small muted">
                Seriennummer {kasse.seriennummer}, TSE „{kasse.tse}“{kasse.kartengeraet && `, Kartengerät „${kasse.kartengeraet}“`}
              </span>
              {kasse.ausserBetriebAm && <Status detail={`seit ${datumDeutsch(kasse.ausserBetriebAm)}`}>Außer Betrieb</Status>}
            </div>
            {!kasse.ausserBetriebAm && (
              <div className="actions">
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setOffen({ art: "ende", kasse })}>
                  Außer Betrieb nehmen
                </button>
                {andere(kasse).length > 0 && (
                  <button type="button" className="btn btn-sm" onClick={() => setOffen({ art: "wechsel", kasse })}>
                    TSE wechseln
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => setOffen({ art: "karte", kasse })}>
                  Kartengerät
                </button>
                <button type="button" className="btn btn-sm" aria-label={`${kasse.name} ändern`} onClick={() => setOffen({ art: "aendern", kasse })}>
                  Ändern
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {bereit.length > 0 && (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setOffen({ art: "neu" })}>
            Weitere Kasse
          </button>
        </div>
      )}
      {offen?.art === "neu" && (
        <FormDialog open title="Weitere Kasse" onClose={schliesse}>
          <KasseFormular tsen={bereit} onFertig={schliesse} onAbbrechen={schliesse} />
        </FormDialog>
      )}
      {offen?.art === "aendern" && (
        <FormDialog open title={`${offen.kasse.name} ändern`} onClose={schliesse}>
          <KasseFormular tsen={bereit} kasse={offen.kasse} onFertig={schliesse} onAbbrechen={schliesse} />
        </FormDialog>
      )}
      {offen?.art === "karte" && <Kartengeraet kasse={offen.kasse} onClose={schliesse} />}
      {offen?.art === "wechsel" && <TseWechseln kasse={offen.kasse} tsen={andere(offen.kasse)} onClose={schliesse} />}
      {offen?.art === "ende" && <AusserBetrieb kasse={offen.kasse} onClose={schliesse} />}
    </section>
  );
}

function MitPinSichern({ tse, arbeit, onClose }: { tse: Tse; arbeit: (adminPin: string) => Promise<unknown>; onClose: () => void }) {
  const [adminPin, setAdminPin] = useState("");
  const pruefung = useSubmitCheck({ adminPin: pinFehler(adminPin) });
  return (
    <Kurzformular titel={`Aufzeichnungen von ${tse.name} sichern`} aktion="Sichern" arbeit={() => arbeit(adminPin)} pruefe={pruefung.check} onClose={onClose}>
      <p style={{ margin: 0 }}>
        Mach das nach Ladenschluss: Solange der Drucker die Aufzeichnungen ausgibt, signiert die TSE nicht. Gelöscht wird dort nichts.
      </p>
      <PinFeld wert={adminPin} onChange={setAdminPin} error={pruefung.error("adminPin")} />
    </Kurzformular>
  );
}

function Tsezeile({ tse }: { tse: Tse }) {
  const router = useRouter();
  const sichere = useServerFn(sichereTseFn);
  const { busy, notice, setNotice, run } = useAction();
  const [mitPin, setMitPin] = useState(false);
  const hole = async (adminPin: string) => {
    const { neu } = await sichere({ data: { id: tse.id, adminPin } });
    await router.invalidate();
    setNotice({ tone: "ok", text: neu ? "Die Aufzeichnungen liegen im Archiv." : "Es gab nichts Neues." });
  };
  const sichern = () => (tse.art === "epson" ? setMitPin(true) : void run(() => hole("")));
  return (
    <li>
      <div>
        <strong>{tse.umgebung === "echt" ? tse.name : `${tse.name} (Test)`}</strong>
        {tse.seriennummer && <span className="small muted lk-serie">Seriennummer {tse.seriennummer}</span>}
        <span className="small muted">
          {tse.zertifikatBis && `Zertifikat bis ${datumDeutsch(tse.zertifikatBis)}. `}
          {tse.gesichertAm ? `Aufzeichnungen zuletzt gesichert am ${formatDateTime(tse.gesichertAm)}.` : "Aufzeichnungen noch nicht gesichert."}
        </span>
        <NoticeBanner notice={notice} />
      </div>
      <div className="actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={sichern}>
          {busy ? "Wird gesichert …" : "Jetzt sichern"}
        </button>
      </div>
      {mitPin && <MitPinSichern tse={tse} arbeit={hole} onClose={() => setMitPin(false)} />}
    </li>
  );
}

export function Tseliste({ tsen }: { tsen: readonly Tse[] }) {
  const [neu, setNeu] = useState(false);
  return (
    <section className="card stack" aria-labelledby="lk-tsen">
      <h2 id="lk-tsen" style={{ margin: 0 }}>
        Technische Sicherheitseinrichtungen (TSE)
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Die Aufzeichnungen der TSE musst du zehn Jahre aufbewahren. Aus der Cloud holt OpenBuch sie jede Nacht ins Archiv, aus einer TSE im Drucker holst du sie
        selbst, am besten jeden Monat.
      </p>
      <ul className="lk-liste">
        {tsen.map((tse) => (
          <Tsezeile key={tse.id} tse={tse} />
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="btn" onClick={() => setNeu(true)}>
          Weitere TSE
        </button>
      </div>
      {neu && (
        <FormDialog open title="Weitere TSE" onClose={() => setNeu(false)}>
          <TseWahl onFertig={() => setNeu(false)} />
        </FormDialog>
      )}
    </section>
  );
}
