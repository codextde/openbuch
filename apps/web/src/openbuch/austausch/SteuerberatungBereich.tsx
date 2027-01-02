import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getKanzlei, saveKanzleiFn } from "../../server/functions/austausch.ts";
import type { getZugaenge } from "../../server/functions/zugang.ts";
import { DatevEinrichtenKarte } from "../datev/DatevHinweis.tsx";
import { KanzleiversandKarte } from "../kanzleiversand/KanzleiversandKarte.tsx";
import { useIstInhaber } from "../rechte/use-recht.tsx";
import { ZUSAMMENARBEIT } from "./begriffe.ts";
import { EmpfehlungHinweis } from "./EmpfehlungHinweis.tsx";

type Kanzlei = Awaited<ReturnType<typeof getKanzlei>>;

/** Suche der Bundessteuerberaterkammer nach Kanzleien, die Steuerberatung anbieten dürfen (§ 86b StBerG) */
const VERZEICHNIS = "https://steuerberaterverzeichnis.berufs-org.de/";

/** Einstellungen › Meine Steuerberatung */
export function SteuerberatungBereich({
  kanzlei,
  datev,
  zugaenge,
}: {
  kanzlei: Kanzlei;
  datev: { beraterNr: string; mandantNr: string };
  zugaenge: Awaited<ReturnType<typeof getZugaenge>>;
}) {
  const inhaber = useIstInhaber();
  return (
    <>
      <KanzleiCard kanzlei={kanzlei} />
      {kanzlei.zusammenarbeit !== "keine" && <ZugangUndNummern kanzlei={kanzlei} datev={datev} zugaenge={zugaenge} />}
      {kanzlei.zusammenarbeit !== "keine" && inhaber && <DatevEinrichtenKarte />}
      {kanzlei.zusammenarbeit !== "keine" && inhaber && <KanzleiversandKarte />}
    </>
  );
}

const FELDER = [
  { name: "kanzlei", label: "Kanzlei", max: 120, autoComplete: "organization" },
  { name: "ansprechpartner", label: "Ansprechpartner", max: 120, autoComplete: "name" },
  { name: "strasse", label: "Straße und Hausnummer", max: 120, autoComplete: "street-address" },
  { name: "plz", label: "PLZ", max: 10, autoComplete: "postal-code" },
  { name: "ort", label: "Ort", max: 80, autoComplete: "address-level2" },
  { name: "telefon", label: "Telefon", max: 40, type: "tel", autoComplete: "tel" },
  { name: "email", label: "E-Mail", max: 200, type: "email", autoComplete: "email" },
  { name: "website", label: "Website", max: 200, type: "url", autoComplete: "url" },
] as const;

function KanzleiCard({ kanzlei }: { kanzlei: Kanzlei }) {
  const router = useRouter();
  const save = useServerFn(saveKanzleiFn);
  const { busy, notice, run } = useAction();
  const [art, setArt] = useState(kanzlei.zusammenarbeit);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const wert = (name: (typeof FELDER)[number]["name"]) => (form.has(name) ? String(form.get(name)) : kanzlei[name]);
    void run(async () => {
      const daten = Object.fromEntries(FELDER.map(({ name }) => [name, wert(name)])) as Record<(typeof FELDER)[number]["name"], string>;
      await save({ data: { zusammenarbeit: art, ...daten } });
      await router.invalidate();
    }, "Gespeichert.");
  }

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="kanzlei-heading">
      <h2 id="kanzlei-heading">Meine Steuerberatung</h2>
      <FieldGroup label="Wie arbeitet ihr zusammen?">
        <div className="kaestchen-liste">
          {ZUSAMMENARBEIT.map(({ value, label, hinweis }) => (
            <label key={value} className="checkbox">
              <input type="radio" name="zusammenarbeit" value={value} checked={art === value} onChange={() => setArt(value)} />
              <span>
                {label}
                <span className="small muted" style={{ display: "block" }}>
                  {hinweis}
                </span>
              </span>
            </label>
          ))}
        </div>
      </FieldGroup>
      {art === "keine" ? (
        <p className="small muted" style={{ margin: 0 }}>
          Du suchst eine? Im <NewTabLink href={VERZEICHNIS}>amtlichen Steuerberaterverzeichnis</NewTabLink> stehen alle zugelassenen Kanzleien.
        </p>
      ) : (
        <div className="form-grid">
          {FELDER.map(({ name, label, max, ...rest }) => (
            <Field key={name} label={label}>
              {(control) => <input {...control} {...rest} name={name} maxLength={max} defaultValue={kanzlei[name]} />}
            </Field>
          ))}
        </div>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}

function ZugangUndNummern({
  kanzlei,
  datev,
  zugaenge,
}: {
  kanzlei: Kanzlei;
  datev: { beraterNr: string; mandantNr: string };
  zugaenge: Awaited<ReturnType<typeof getZugaenge>>;
}) {
  const lokal = zugaenge.mode === "lokal";
  const konten = (lokal ? zugaenge.accounts : zugaenge.ssoAccounts).filter(({ role }) => role === "steuerberatung");
  return (
    <section className="card" aria-labelledby="kanzlei-zugang-heading">
      <h2 id="kanzlei-zugang-heading">Zugang und Export</h2>
      <EmpfehlungHinweis empfehlung={kanzlei} />
      <dl className="facts">
        <dt>Zugang</dt>
        <dd>
          {konten.length === 0 ? "Noch keiner. " : `${konten.map(({ name }) => name).join(", ")}. `}
          <Link
            to="/einstellungen"
            search={{ bereich: lokal ? "sicherheit" : "zugaenge" }}
            {...(konten.length === 0 && lokal ? { hash: "zugang-einladen" } : {})}
          >
            {konten.length === 0 && lokal ? "Einladen" : "Verwalten"}
          </Link>
        </dd>
        <dt>Berater- und Mandantennummer</dt>
        <dd>
          {datev.beraterNr && datev.mandantNr ? `${datev.beraterNr} / ${datev.mandantNr}. ` : "Noch nicht eingetragen. "}
          <Link to="/einstellungen" search={{ bereich: "export" }}>
            Zum DATEV-Export
          </Link>
        </dd>
        <dt>Fragen</dt>
        <dd>
          Am Beleg, am Umsatz oder unter <Link to="/austausch">Austausch</Link>
        </dd>
      </dl>
    </section>
  );
}
