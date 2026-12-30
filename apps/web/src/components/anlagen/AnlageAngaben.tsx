import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import type { useAction } from "../../lib/use-action.ts";
import { saveAssetDetailsFn } from "../../server/functions/anlagen.ts";
import type { getAssetDetail } from "../../server/functions/assets.ts";
import { Field } from "../Field.tsx";
import { Select } from "../Select.tsx";

type Angaben = Awaited<ReturnType<typeof getAssetDetail>>["angaben"];

/** Inventarnummer, Standort und Antrieb: lassen sich auch nach dem Buchen ändern, deshalb ein eigenes Formular */
export function AnlageAngaben({
  id,
  angaben,
  fahrzeug,
  antriebFest,
  busy,
  run,
}: {
  id: string;
  angaben: Angaben;
  fahrzeug: boolean;
  /** Antrieb, der schon durch Privatnutzung oder Elektro-AfA feststeht */
  antriebFest: Angaben["antrieb"];
  busy: boolean;
  run: ReturnType<typeof useAction>["run"];
}) {
  const router = useRouter();
  const save = useServerFn(saveAssetDetailsFn);
  const [werte, setWerte] = useState({
    inventarnummer: angaben.inventarnummer ?? "",
    seriennummer: angaben.seriennummer,
    standort: angaben.standort,
    person: angaben.person,
    antrieb: angaben.antrieb,
  });
  const text = (key: "inventarnummer" | "seriennummer" | "standort" | "person", label: string, labelEnd?: ReactNode) => (
    <Field label={label} labelEnd={labelEnd}>
      {(control) => (
        <input
          {...control}
          value={werte[key]}
          maxLength={key === "inventarnummer" ? 60 : 120}
          onChange={(event) => setWerte({ ...werte, [key]: event.target.value })}
        />
      )}
    </Field>
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await save({ data: { id, ...werte } });
      await router.invalidate({ sync: true });
    }, "Gespeichert.");
  };
  return (
    <form noValidate className="card stack" onSubmit={submit} aria-labelledby="inventar-heading">
      <h2 id="inventar-heading">Inventar</h2>
      <fieldset className="stack fieldset-plain" disabled={busy}>
        <div className="form-grid">
          {text(
            "inventarnummer",
            "Inventarnummer",
            !werte.inventarnummer && (
              <button
                type="button"
                className="btn btn-ghost field-label-action"
                aria-label={`Inventarnummer ${angaben.vorschlag} übernehmen`}
                onClick={() => setWerte({ ...werte, inventarnummer: angaben.vorschlag })}
              >
                {angaben.vorschlag} übernehmen
              </button>
            ),
          )}
          {text("seriennummer", "Seriennummer")}
          {text("standort", "Standort")}
          {text("person", "Zuständig")}
          {fahrzeug && (
            <Field
              label="Antrieb"
              hint={antriebFest ? "Steht durch Privatnutzung oder Abschreibung fest." : "Die Anlage EÜR fragt nach Elektro- und Plug-in-Hybrid-Fahrzeugen."}
            >
              {(control) => (
                <Select
                  {...control}
                  value={antriebFest ?? werte.antrieb ?? ""}
                  disabled={antriebFest !== null}
                  onChange={(antrieb) => setWerte({ ...werte, antrieb: (antrieb || null) as Angaben["antrieb"] })}
                  options={[
                    { value: "", label: "Nicht angegeben" },
                    { value: "elektro", label: "Elektro" },
                    { value: "hybrid", label: "Plug-in-Hybrid" },
                    { value: "andere", label: "Anderer, auch Hybrid ohne Stecker" },
                  ]}
                />
              )}
            </Field>
          )}
        </div>
        <div className="actions">
          <button type="submit" className="btn">
            Inventar speichern
          </button>
        </div>
      </fieldset>
    </form>
  );
}
