import { isKapitalgesellschaft, isPersonengesellschaft, reisendeBezeichnung, type Reisender } from "@haben/core";
import { useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { KostenstelleWahl } from "../../components/KostenstelleWahl.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import type { Formulardaten, ReiseZustand } from "./use-reise.ts";
import { type kopfFehler, mitUebernachtung, nachtFraglich } from "./zustand.ts";

/* Wer, wohin, warum und wann */

type Fehler = (feld: keyof ReturnType<typeof kopfFehler>) => string | undefined;

/** Wen das Konto abrechnen darf: Beschäftigte mit dem Recht „Lohn“, dich selbst mit dem Recht „Buchhaltung“ */
function reisendeZurWahl({ rechtsform, darf, personen }: Formulardaten): { value: Reisender; label: string }[] {
  const selbst: Reisender = isKapitalgesellschaft(rechtsform) ? "gesellschafter" : "inhaber";
  return [
    ...(darf.buchhaltung ? [{ value: selbst, label: reisendeBezeichnung(selbst, rechtsform) }] : []),
    ...(darf.lohn && personen.length > 0 ? [{ value: "mitarbeiter" as const, label: "Mitarbeiter" }] : []),
  ];
}

function Person({ z, data, error }: { z: ReiseZustand; data: Formulardaten; error: Fehler }) {
  const { f, aendern } = z;
  if (f.reisender === "mitarbeiter") {
    const options = data.personen.filter((p) => !p.austritt || p.austritt >= f.beginn || p.id === f.employeeId).map((p) => ({ value: p.id, label: p.name }));
    return (
      <Field label="Mitarbeiter" error={error("person")}>
        {(control) => (
          <Select {...control} options={options} value={f.employeeId} placeholder="Person wählen" onChange={(employeeId) => aendern({ employeeId })} />
        )}
      </Field>
    );
  }
  if (isPersonengesellschaft(data.rechtsform)) {
    return (
      <GbrPartnerSelect
        partners={data.partner}
        value={f.gbrPartnerNumber ?? undefined}
        onChange={(nr) => aendern({ gbrPartnerNumber: nr ?? null })}
        error={error("person")}
      />
    );
  }
  return (
    <Field label="Name" error={error("person")}>
      {(control) => <input {...control} value={f.name} maxLength={200} autoComplete="name" onChange={(e) => aendern({ name: e.target.value })} required />}
    </Field>
  );
}

function Zeitpunkt({ z, feld, label, error }: { z: ReiseZustand; feld: "beginn" | "ende"; label: string; error: Fehler }) {
  const { f, aendern } = z;
  const zeit = `${feld}Zeit` as const;
  return (
    <div className="reise-zeitpunkt">
      <Field label={label} error={error(feld) ?? (feld === "ende" ? error("zukunft") : undefined)}>
        {(control) => <DatumFeld {...control} value={f[feld]} onChange={(datum) => aendern({ [feld]: datum })} required />}
      </Field>
      <Field label={feld === "beginn" ? "Abfahrt" : "Ankunft"} error={error(zeit)}>
        {(control) => (
          <input
            {...control}
            value={f[zeit]}
            inputMode="numeric"
            placeholder="8:30"
            maxLength={5}
            onChange={(e) => aendern({ [zeit]: e.target.value })}
            required
          />
        )}
      </Field>
    </div>
  );
}

/** Zwei Termine an einem Tag sind eine Reise mit Pause: Erst zusammen kommen sie auf mehr als 8 Stunden (Rn. 48 des BMF-Schreibens) */
function Pause({ z, error }: { z: ReiseZustand; error: Fehler }) {
  const { f, aendern } = z;
  const [offen, setOffen] = useState(f.unterbrechung !== "");
  const umschalten = (an: boolean) => {
    setOffen(an);
    if (!an) aendern({ unterbrechung: "" });
  };
  return (
    <div className="reise-pause">
      <label className="checkbox">
        <input type="checkbox" checked={offen} onChange={(e) => umschalten(e.target.checked)} />
        Zwischendurch zu Hause oder im Betrieb
      </label>
      {offen && (
        <Field label="Wie lange?" error={error("unterbrechung")} hint="In Stunden, etwa 1:30. Zwei Termine an einem Tag trägst du als eine Reise ein.">
          {(control) => (
            <input
              {...control}
              value={f.unterbrechung}
              inputMode="numeric"
              placeholder="1:30"
              maxLength={6}
              onChange={(e) => aendern({ unterbrechung: e.target.value })}
            />
          )}
        </Field>
      )}
    </div>
  );
}

export function ReiseKopf({ z, data, error }: { z: ReiseZustand; data: Formulardaten; error: Fehler }) {
  const titel = useId();
  const { f, aendern } = z;
  const wahl = reisendeZurWahl(data);
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Reise</h2>
      {wahl.length > 1 && (
        <Optionsfelder
          label="Wer ist gereist?"
          options={wahl}
          value={f.reisender}
          onChange={(reisender) => aendern({ reisender, employeeId: reisender === "mitarbeiter" && data.personen.length === 1 ? data.personen[0]!.id : null })}
        />
      )}
      <div className="form-grid">
        <Person z={z} data={data} error={error} />
        <Field label="Ziel" error={error("ziel")}>
          {(control) => <input {...control} value={f.ziel} maxLength={300} placeholder="Berlin" onChange={(e) => aendern({ ziel: e.target.value })} required />}
        </Field>
        <Field label="Anlass" error={error("anlass")}>
          {(control) => (
            <input
              {...control}
              value={f.anlass}
              maxLength={500}
              placeholder="Messe, Kundentermin"
              onChange={(e) => aendern({ anlass: e.target.value })}
              required
            />
          )}
        </Field>
      </div>
      <div className="reise-zeiten">
        <Zeitpunkt z={z} feld="beginn" label="Beginn" error={error} />
        <Zeitpunkt z={z} feld="ende" label="Ende" error={error} />
      </div>
      <p className="small muted reise-zeiten-hinweis">Von der Wohnung oder dem Betrieb und zurück dorthin.</p>
      {nachtFraglich(f) && (
        <label className="checkbox">
          <input type="checkbox" checked={f.ohneUebernachtung} onChange={(e) => aendern({ ohneUebernachtung: e.target.checked })} />
          Über Nacht unterwegs, ohne zu übernachten
        </label>
      )}
      {!mitUebernachtung(f) && <Pause z={z} error={error} />}
      <div className="form-grid">
        <KostenstelleWahl kostenstellen={data.kostenstellen} value={f.kost1Id} onChange={(kost1Id) => aendern({ kost1Id })} />
        <Field label="Notiz (optional)">
          {(control) => <input {...control} value={f.notiz} maxLength={1000} onChange={(e) => aendern({ notiz: e.target.value })} />}
        </Field>
      </div>
    </section>
  );
}
