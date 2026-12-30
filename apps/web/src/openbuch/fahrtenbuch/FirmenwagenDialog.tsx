import { type DLS_ANSCHAFFUNG, fahrerzeitraumFehler, formatDecimal, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { AnlageDatumFeld } from "../../components/AnlageDatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { FormUnavailable } from "../../components/SendMailUnavailable.tsx";
import { errorMessage } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useFokusNachSperre } from "../../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { FahrerFelder, type FahrerZeile } from "./FahrerFelder.tsx";
import { getDlsAngaben, saveDlsAngaben } from "../../server/functions/openbuch-dls-fahrtenbuch.ts";

type Stand = Awaited<ReturnType<typeof getDlsAngaben>>;
type Anschaffung = keyof typeof DLS_ANSCHAFFUNG;

const TITEL = "Fahrer und Fahrzeug";
const ANSCHAFFUNG: Record<Anschaffung, string> = { kauf: "Gekauft", leasing: "Geleast", miete: "Gemietet", sonstiges: "Anders" };
const ARTEN = Object.entries(ANSCHAFFUNG).map(([value, label]) => ({ value, label }));

/** Fahrer und Fahrzeugschein eines Firmenwagens für die Lohnsteuer-Prüfung */
export function FirmenwagenDialog({ fahrzeugId, onClose, onDone }: { fahrzeugId: string; onClose: () => void; onDone: () => void }) {
  const laden = useServerFn(getDlsAngaben);
  const [stand, setStand] = useState<Stand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aktion = useAction();
  useEffect(() => {
    laden({ data: fahrzeugId }).then(
      (s) => (s.mitarbeiter.length > 0 ? setStand(s) : setError("Leg zuerst unter Lohn den Mitarbeiter an, der den Wagen fährt.")),
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [laden, fahrzeugId]);
  return (
    <FormDialog open title={TITEL} onClose={onClose} gesperrt={aktion.busy}>
      {stand ? (
        <Formular fahrzeugId={fahrzeugId} stand={stand} aktion={aktion} onClose={onClose} onDone={onDone} />
      ) : (
        <div className="form-dialog-message">
          <FormUnavailable loading={!error} error={error} onCancel={onClose} />
        </div>
      )}
    </FormDialog>
  );
}

const zahlText = (wert: number | null | undefined) => (wert === null || wert === undefined ? "" : String(wert));

/** Ein Beginn wird nie vorgeschlagen: Er entscheidet, welche Fahrten in der Datei bei wem stehen */
function startFahrer({ fahrer, mitarbeiter }: Stand): FahrerZeile[] {
  const [einziger, zweiter] = mitarbeiter;
  if (fahrer.length === 0) return [{ fahrerId: einziger && !zweiter ? einziger.id : "", von: "", bis: "" }];
  return fahrer.map(({ fahrerId, von, bis }) => ({ fahrerId, von, bis: bis ?? "" }));
}

function startwerte({ angaben: a, vorschlag }: Stand) {
  const listenpreis = a ? a.listenpreis : (vorschlag?.listenpreis ?? null);
  return {
    fin: a?.fin ?? "",
    fahrzeugart: a?.fahrzeugart ?? "",
    kraftstoffcode: a?.kraftstoffcode ?? "",
    erstzulassung: a?.erstzulassung ?? "",
    besitzAb: (a ? a.besitzAb : vorschlag?.besitzAb) ?? "",
    anschaffung: a?.anschaffung ?? vorschlag?.anschaffung ?? "kauf",
    listenpreis: listenpreis === null ? "" : formatDecimal(listenpreis),
    akku: a?.akku ?? "",
    reichweite: zahlText(a?.reichweite),
    co2: zahlText(a?.co2),
  };
}

const ganzeZahl = (text: string) => (text.trim() === "" ? null : Number(text));
const keineZahl = (text: string) => (/^\d{0,5}$/.test(text.trim()) ? null : "Trag eine ganze Zahl ein.");

function Formular({
  fahrzeugId,
  stand,
  aktion: { busy, notice, run },
  onClose,
  onDone,
}: {
  fahrzeugId: string;
  stand: Stand;
  aktion: ReturnType<typeof useAction>;
  onClose: () => void;
  onDone: () => void;
}) {
  const speichern = useServerFn(saveDlsAngaben);
  useFokusNachSperre(busy);
  const [w, setW] = useState(() => startwerte(stand));
  const set = (neu: Partial<typeof w>) => setW((alt) => ({ ...alt, ...neu }));
  const [zeilen, setZeilen] = useState(() => startFahrer(stand));
  const fahrer = zeilen.map((z) => ({ ...z, bis: z.bis || null }));
  const listenpreis = w.listenpreis.trim() === "" ? null : parseEuro(w.listenpreis);
  const { form, error, check } = useSubmitCheck<string>({
    ...fahrerzeitraumFehler(fahrer),
    fin: /^[a-z0-9]{5,17}$/i.test(w.fin.trim()) ? null : "Trag die Nummer ein: bis zu 17 Buchstaben und Ziffern ohne Leerzeichen.",
    kraftstoffcode: /^\d{0,4}$/.test(w.kraftstoffcode.trim()) ? null : "Der Code hat bis zu vier Ziffern.",
    listenpreis: w.listenpreis.trim() === "" || (listenpreis !== null && listenpreis > 0) ? null : "Trag einen Betrag ein, etwa 42.500,00.",
    co2: keineZahl(w.co2),
    reichweite: keineZahl(w.reichweite),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const data = {
      ...w,
      vehicleId: fahrzeugId,
      fahrer,
      erstzulassung: w.erstzulassung || null,
      besitzAb: w.besitzAb || null,
      listenpreis,
      co2: ganzeZahl(w.co2),
      reichweite: ganzeZahl(w.reichweite),
    };
    void run(async () => {
      await speichern({ data });
      onDone();
    });
  }

  const text = (key: "fin" | "fahrzeugart" | "kraftstoffcode" | "listenpreis" | "akku" | "reichweite" | "co2", maxLength: number) => ({
    maxLength,
    autoComplete: "off",
    value: w[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });
  const personen = stand.mitarbeiter.map((m) => ({ value: m.id, label: `${m.vorname} ${m.nachname}`, description: `Personalnummer ${m.personalnummer}` }));
  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label={TITEL}>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <FahrerFelder zeilen={zeilen} setZeilen={setZeilen} personen={personen} error={error} />
        <p className="small muted" style={{ margin: 0 }}>
          Was in Klammern steht, ist das Feld im Fahrzeugschein. Was du nicht weißt, bleibt leer.
        </p>
        <div className="form-row cols-2">
          <Field label="Fahrzeug-Identifizierungsnummer (E)" error={error("fin")}>
            {(control) => <input {...control} {...text("fin", 17)} required autoCapitalize="characters" spellCheck={false} />}
          </Field>
          <Field label="Erstzulassung (B)">
            {(control) => <AnlageDatumFeld {...control} value={w.erstzulassung} onChange={(erstzulassung) => set({ erstzulassung })} />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Fahrzeugart (5)">{(control) => <input {...control} {...text("fahrzeugart", 100)} placeholder="Pkw Kombilimousine" />}</Field>
          <Field label="Kraftstoffcode (10)" error={error("kraftstoffcode")}>
            {(control) => <input {...control} {...text("kraftstoffcode", 4)} inputMode="numeric" placeholder="0004" />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Im Betrieb seit">{(control) => <AnlageDatumFeld {...control} value={w.besitzAb} onChange={(besitzAb) => set({ besitzAb })} />}</Field>
          <Field label="Anschaffung">
            {(control) => <Select {...control} value={w.anschaffung} options={ARTEN} onChange={(a) => set({ anschaffung: a as Anschaffung })} />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Bruttolistenpreis (€)" error={error("listenpreis")}>
            {(control) => <input {...control} {...text("listenpreis", 20)} className="amount" inputMode="decimal" />}
          </Field>
          <Field label="CO₂ in g/km (V.7)" error={error("co2")}>
            {(control) => <input {...control} {...text("co2", 5)} inputMode="numeric" />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Akku in kWh">{(control) => <input {...control} {...text("akku", 30)} />}</Field>
          <Field label="Elektrische Reichweite (km)" error={error("reichweite")}>
            {(control) => <input {...control} {...text("reichweite", 5)} inputMode="numeric" />}
          </Field>
        </div>
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
