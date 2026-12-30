import { RECHTSFORMEN, type Rechtsform } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { createFirma, type getNeueFirma, startOwnPassword } from "../../server/functions/firmen.ts";
import { FIRMENFARBEN, type FirmenAngaben, firmenAngabenSchema, kennungAus } from "./angaben.ts";
import { FirmenKachel } from "./FirmenRahmen.tsx";
import { PasswortVorher } from "./PasswortVorher.tsx";

type Vorgaben = Awaited<ReturnType<typeof getNeueFirma>>;

function Farbwahl({ farbe, setFarbe }: { farbe: string; setFarbe: (farbe: string) => void }) {
  return (
    <fieldset className="fieldset-plain">
      <legend>Farbe</legend>
      <div className="color-swatches firmen-farben">
        {FIRMENFARBEN.map((hex) => (
          <button key={hex} type="button" className="color-swatch" aria-label={`Farbe ${hex}`} aria-pressed={hex === farbe} onClick={() => setFarbe(hex)}>
            <span style={{ background: hex }} />
          </button>
        ))}
      </div>
      <p className="field-hint">Daran erkennst du oben in der Navigation, in welcher Firma du gerade arbeitest.</p>
    </fieldset>
  );
}

function Kuerzel({ wert, mehrere, onChange, error }: { wert: string; mehrere: boolean; onChange: (wert: string) => void; error?: string | undefined }) {
  return (
    <Field
      label="Kürzel in der Adresse"
      hint={`Die Firma öffnet unter /f/${wert || "…"}/${mehrere ? "" : ", die bisherige bekommt ebenso ein Kürzel"}. Später nicht mehr änderbar.`}
      error={error}
    >
      {(control) => (
        <input
          {...control}
          value={wert}
          onChange={(event) => onChange(event.target.value.toLowerCase())}
          maxLength={40}
          required
          autoCapitalize="none"
          spellCheck={false}
        />
      )}
    </Field>
  );
}

/** Kürzel aus dem Namen, bis jemand ein eigenes eintippt; ein vergebenes bekommt eine Zahl */
function vorschlag(name: string, vergeben: readonly string[]): string {
  if (!name.trim()) return "";
  const wunsch = kennungAus(name);
  const frei = [wunsch, ...Array.from({ length: 98 }, (_, i) => `${wunsch.slice(0, 37)}-${i + 2}`)];
  return frei.find((kennung) => !vergeben.includes(kennung)) ?? wunsch;
}

/** Statt des Formulars, solange noch jemand anders in den Zugang kommen könnte */
export function ErstPasswort() {
  const starten = useServerFn(startOwnPassword);
  const { busy, notice, run } = useAction();
  const weiter = () => run(async () => window.location.assign((await starten()).url));
  return (
    <div className="card stack">
      <PasswortVorher danach="Melde dich dann an und leg die Firma an.">
        <Link to="/firmen" className="btn">
          Abbrechen
        </Link>
        <button type="button" className="btn btn-primary" onClick={() => void weiter()} disabled={busy}>
          Neues Passwort setzen
        </button>
      </PasswortVorher>
      <NoticeBanner notice={notice} />
    </div>
  );
}

export function NeueFirmaFormular({ vorgaben }: { vorgaben: Vorgaben }) {
  const router = useRouter();
  const anlegen = useServerFn(createFirma);
  const { busy, notice, run } = useAction();
  const [name, setName] = useState("");
  const [eigenes, setEigenes] = useState<string | null>(null);
  const [rechtsform, setRechtsform] = useState<Rechtsform>("gmbh");
  const [kontenrahmen, setKontenrahmen] = useState<"SKR03" | "SKR04">("SKR03");
  const [farbe, setFarbe] = useState(vorgaben.farbe);
  const [vorlage, setVorlage] = useState<number | null>(null);
  const kennung = eigenes ?? vorschlag(name, vorgaben.vergeben);
  const angaben: FirmenAngaben = { name, kennung, farbe, rechtsform, kontenrahmen, vorlage };
  const { error: ungueltig } = firmenAngabenSchema.safeParse(angaben);
  const meldung = (feld: string) => ungueltig?.issues.find(({ path }) => path[0] === feld)?.message ?? null;
  const { form, error, check } = useSubmitCheck({
    name: meldung("name"),
    kennung: vorgaben.vergeben.includes(kennung) ? "Das Kürzel hat schon eine andere Firma." : name.trim() ? meldung("kennung") : null,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await anlegen({ data: angaben });
      await router.navigate({ to: "/firmen" });
    });
  }

  return (
    <form ref={form} className="card stack" onSubmit={onSubmit} noValidate>
      <p>
        Jede Firma hat eine eigene Buchhaltung mit eigenen Kontakten, Belegen, Nummern und Steuern. Du wechselst oben in der Navigation, mit demselben Zugang.
        Andere Personen sehen die neue Firma erst, wenn du sie dort einlädst.
      </p>
      <Field label="Name der Firma" error={error("name")}>
        {(control) => (
          <div className="firmen-name">
            <FirmenKachel name={name.trim() || "?"} farbe={farbe} />
            <input {...control} name="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required autoComplete="off" />
          </div>
        )}
      </Field>
      <div className="form-row cols-2">
        <Field label="Rechtsform">
          {(control) => (
            <select {...control} value={rechtsform} onChange={(event) => setRechtsform(event.target.value as Rechtsform)}>
              {Object.entries(RECHTSFORMEN).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Kontenrahmen" hint="Frag im Zweifel deine Steuerberatung. Nach der ersten Buchung steht er fest.">
          {(control) => (
            <select {...control} value={kontenrahmen} onChange={(event) => setKontenrahmen(event.target.value === "SKR04" ? "SKR04" : "SKR03")}>
              <option value="SKR03">SKR03</option>
              <option value="SKR04">SKR04</option>
            </select>
          )}
        </Field>
      </div>
      <Farbwahl farbe={farbe} setFarbe={setFarbe} />
      <Kuerzel wert={kennung} mehrere={vorgaben.mehrere} onChange={setEigenes} error={error("kennung")} />
      <Field
        label="Vorlage"
        hint="Übernimmt Beleggestaltung, Texte, Zahlungsbedingungen, Einheiten und Artikel. Kontakte, Logo, Bankverbindung und Steuernummern bleiben, wo sie sind."
      >
        {(control) => (
          <select {...control} value={vorlage ?? ""} onChange={(event) => setVorlage(event.target.value ? Number(event.target.value) : null)}>
            <option value="">Leer beginnen</option>
            {vorgaben.vorlagen.map((firma) => (
              <option key={firma.nr} value={firma.nr}>
                Aus „{firma.name}“ übernehmen
              </option>
            ))}
          </select>
        )}
      </Field>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <Link to="/firmen" className="btn">
          Abbrechen
        </Link>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Firma anlegen
        </button>
      </div>
    </form>
  );
}
