import { ANREDE_VORSCHLAEGE, anzeigename, LEERER_PERSONENNAME, MAX_ANREDE, nameAufteilen, type Personenname } from "@haben/core";
import { type ReactNode, useId, useState } from "react";
import { Field } from "../Field.tsx";

/**
 * Name in einem Feld (Firma, Verein, Amt) oder in Teilen (Person), am Kontakt und am Ansprechpartner. Beim Wechsel steht die
 * Aufteilung als Vorschlag in den Feldern; gespeichert wird sie mit dem Formular. `name` geht in beiden Fällen mit.
 */
export function PersonennameFelder({
  name,
  person,
  einzelfeld,
  onGeaendert,
  autoFocus = false,
}: {
  name: string;
  person: Personenname | null | undefined;
  /** Das Feld für den ganzen Namen; bekommt den Namen, mit dem es beginnt */
  einzelfeld: (vorgabe: string) => ReactNode;
  onGeaendert?: (() => void) | undefined;
  autoFocus?: boolean;
}) {
  const [teile, setTeile] = useState<Personenname | null>(person ?? null);
  const [ganzerName, setGanzerName] = useState(name);
  /** Erst nach einem Wechsel nimmt das erste Feld den Fokus, nicht beim Laden der Seite */
  const [gewechselt, setGewechselt] = useState(false);
  const container = useId();

  function wechseln() {
    const feld = document.getElementById(container)?.querySelector<HTMLInputElement>('input[name="name"]');
    if (teile) setGanzerName(anzeigename(teile));
    setTeile(teile ? null : { ...LEERER_PERSONENNAME, ...nameAufteilen(feld?.value ?? ganzerName) });
    setGewechselt(true);
    onGeaendert?.();
  }

  return (
    <div id={container} className="stack personenname" style={{ gap: 8 }}>
      {teile ? <Teile teile={teile} onChange={setTeile} autoFocus={autoFocus || gewechselt} /> : einzelfeld(ganzerName)}
      <div>
        <button type="button" className="link-button small" onClick={wechseln}>
          {teile ? "Name in einem Feld" : "Als Person mit Vor- und Nachname"}
        </button>
      </div>
    </div>
  );
}

function Teile({ teile, onChange, autoFocus }: { teile: Personenname; onChange: (teile: Personenname) => void; autoFocus: boolean }) {
  const liste = useId();
  const text = (key: keyof Personenname) => ({
    name: `person.${key}`,
    value: teile[key],
    onChange: (e: { target: { value: string } }) => onChange({ ...teile, [key]: e.target.value }),
    autoComplete: "off",
  });
  const name = anzeigename(teile);
  return (
    <>
      <input type="hidden" name="name" value={name} />
      <div className="form-row cols-2">
        <Field label="Anrede">
          {(control) => <input {...control} {...text("anrede")} list={liste} maxLength={MAX_ANREDE} placeholder="Frau, Herr, Familie" autoFocus={autoFocus} />}
        </Field>
        <Field label="Titel">{(control) => <input {...control} {...text("titel")} maxLength={50} placeholder="z. B. Dr." />}</Field>
      </div>
      <datalist id={liste}>
        {ANREDE_VORSCHLAEGE.map((anrede) => (
          <option key={anrede} value={anrede} />
        ))}
      </datalist>
      <div className="form-row cols-2">
        <Field label="Vorname">{(control) => <input {...control} {...text("vorname")} maxLength={100} />}</Field>
        <Field label="Nachname" hint={name ? `Auf Belegen: ${name}` : undefined}>
          {(control) => <input {...control} {...text("nachname")} maxLength={100} required={!teile.vorname.trim()} />}
        </Field>
      </div>
    </>
  );
}

/** Die Teile aus dem Formular; null = Name in einem Feld */
export function personAusEingaben(form: FormData): Personenname | null {
  if (!form.has("person.nachname")) return null;
  const teil = (key: keyof Personenname) => String(form.get(`person.${key}`) ?? "").trim();
  return { anrede: teil("anrede"), titel: teil("titel"), vorname: teil("vorname"), nachname: teil("nachname") };
}
