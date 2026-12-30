import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { Field } from "../../components/Field.tsx";
import { FilterLeiste } from "../../components/ListenFilter.tsx";
import { Select } from "../../components/Select.tsx";
import { ZeitraumPicker } from "../../components/ZeitraumPicker.tsx";
import { zeitraumFelder } from "../../lib/listen-zeitraum.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { AnmeldungenListe } from "../../openbuch/protokoll/AnmeldungenListe.tsx";
import { PROTOKOLL_BEREICH_LISTE, PROTOKOLL_BEREICHE } from "../../openbuch/protokoll/begriffe.ts";
import { ProtokollListe } from "../../openbuch/protokoll/ProtokollListe.tsx";
import { getAnmeldungen, getProtokoll } from "../../server/functions/protokoll.ts";
import styles from "../../styles/auswertungen.css?url";

/** Änderungsprotokoll und Anmeldungen; jeder Filter steht in der Adresse */
export const Route = createFileRoute("/_app/einstellungen_/protokoll")({
  validateSearch: z.object({
    ansicht: z.optional(z.enum(["anmeldungen"])),
    bereich: z.optional(z.enum([...PROTOKOLL_BEREICH_LISTE, "technik"])),
    person: z.optional(z.string().check(z.maxLength(100))),
    ...zeitraumFelder,
    datensatz: z.optional(z.uuid()),
    /** Ältere Einträge: unter dieser Nummer */
    vor: z.optional(z.number().check(z.int(), z.positive())),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps: { ansicht, person, von, bis, ...rest } }) => {
    if (ansicht === "anmeldungen") return { ansicht, ...(await getAnmeldungen({ data: { person: person === "system" ? undefined : person, von, bis } })) };
    return { ansicht: "aenderungen" as const, ...(await getProtokoll({ data: { person, von, bis, ...rest } })) };
  },
  head: () => ({ meta: [{ title: tabTitel("Änderungsprotokoll") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ProtokollSeite,
});

const REITER = [
  { ansicht: undefined, label: "Änderungen" },
  { ansicht: "anmeldungen", label: "Anmeldungen" },
] as const;

function ProtokollSeite() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/einstellungen">Einstellungen</Link> ›{" "}
            <Link to="/einstellungen" search={{ bereich: "betrieb" }}>
              Prüfung und Betrieb
            </Link>
          </div>
          <h1>Änderungsprotokoll</h1>
        </div>
      </div>
      <nav className="tabs" aria-label="Ansicht wählen">
        {REITER.map(({ ansicht, label }) => (
          <Link
            key={label}
            to="/einstellungen/protokoll"
            search={{ ansicht, person: search.person, von: search.von, bis: search.bis }}
            activeProps={{}}
            className={search.ansicht === ansicht ? "tab active" : "tab"}
            aria-current={search.ansicht === ansicht ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <Filter />
      {data.ansicht === "anmeldungen" ? (
        <AnmeldungenListe anmeldungen={data.anmeldungen} ipSpeichern={data.ipSpeichern} />
      ) : (
        <ProtokollListe zeilen={data.zeilen} weiter={data.weiter} datensatz={search.datensatz} />
      )}
    </>
  );
}

function Filter() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/einstellungen/protokoll" });
  const setze = (neu: Partial<typeof search>) => void navigate({ search: (alt) => ({ ...alt, vor: undefined, ...neu }) });
  const aenderungen = data.ansicht === "aenderungen";
  const n = aenderungen ? data.zeilen.length : data.anmeldungen.length;
  const mehr = aenderungen && (data.weiter !== null || search.vor !== undefined);
  const { bereich, person, von, bis, datensatz } = search;
  const csv = new URLSearchParams(Object.entries({ bereich, person, von, bis, datensatz }).filter((paar): paar is [string, string] => paar[1] !== undefined));
  return (
    <FilterLeiste
      label="Protokoll filtern"
      zaehler={mehr ? `${n} Einträge auf dieser Seite` : `${n} ${n === 1 ? "Eintrag" : "Einträge"}`}
      aktion={
        aenderungen && n > 0 ? (
          <a className="btn btn-sm" href={`/api/aenderungsprotokoll?${csv}`} download>
            Als CSV herunterladen
          </a>
        ) : undefined
      }
    >
      <ZeitraumPicker zeitraum={{ von, bis }} onChange={(zeitraum) => setze({ von: zeitraum.von, bis: zeitraum.bis })} />
      {aenderungen && (
        <Field label="Bereich" hideLabel>
          {(control) => (
            <Select
              {...control}
              value={bereich ?? ""}
              options={[
                { value: "", label: "Alle Bereiche" },
                ...PROTOKOLL_BEREICH_LISTE.map((value) => ({ value: value as string, label: PROTOKOLL_BEREICHE[value].label as string })),
                { value: "technik", label: "Technische Einträge" },
              ]}
              onChange={(value) => setze({ bereich: (value || undefined) as typeof bereich })}
            />
          )}
        </Field>
      )}
      <Field label="Person" hideLabel>
        {(control) => (
          <Select
            {...control}
            value={person ?? ""}
            options={[
              { value: "", label: "Alle Personen" },
              ...data.personen.map(({ id, name }) => ({ value: id, label: name })),
              ...(aenderungen ? [{ value: "system", label: "OpenBuch selbst" }] : []),
            ]}
            onChange={(value) => setze({ person: value || undefined })}
          />
        )}
      </Field>
    </FilterLeiste>
  );
}
