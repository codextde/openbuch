import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { z } from "zod/mini";
import { Field } from "../../components/Field.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { TagCombobox } from "../../components/TagCombobox.tsx";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { AufgabeDialog } from "../../openbuch/aufgaben/AufgabeDialog.tsx";
import { AufgabenListe } from "../../openbuch/aufgaben/AufgabenListe.tsx";
import { ABSCHNITTE, nachAbschnitt } from "../../openbuch/aufgaben/faellig.ts";
import { Vorschlaege } from "../../openbuch/aufgaben/Vorschlaege.tsx";
import { holeAufgabe, holeAufgaben } from "../../server/functions/kontaktpflege.ts";
import type { Aufgabe } from "../../server/modules/kontaktpflege/index.ts";

export const Route = createFileRoute("/_app/aufgaben")({
  validateSearch: z.object({
    stand: z.optional(z.literal("erledigt")),
    /** Zugang, dessen Aufgaben die Liste zeigt; ohne alle */
    wer: z.optional(z.string().check(z.maxLength(200))),
    tags: z.optional(z.array(z.string().check(z.maxLength(200)))),
    suche: z.optional(z.string().check(z.maxLength(200))),
    /** Diese Aufgabe gleich öffnen, etwa aus einer Benachrichtigung */
    aufgabe: z.optional(z.uuid()),
    neu: z.optional(z.literal(1)),
  }),
  loaderDeps: ({ search: { stand, wer, tags, suche } }) => ({ stand, wer, tags, suche }),
  loader: ({ deps: { stand, wer, tags, suche } }) =>
    holeAufgaben({ data: { stand: stand ?? "offen", zustaendig: wer ?? null, tags: tags ?? [], suche: suche ?? "" } }),
  head: () => ({ meta: [{ title: tabTitel("Aufgaben") }] }),
  component: AufgabenPage,
});

function AufgabenPage() {
  const { aufgaben, vorschlaege, heute } = Route.useLoaderData();
  const { stand, wer, tags, suche } = Route.useSearch();
  const { notice, setNotice, offen, oeffneNeue, zu } = useOffeneAufgabe();
  const router = useRouter();
  const gefiltert = Boolean(wer || tags?.length || suche);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/aufgaben")}</div>
          <h1>Aufgaben</h1>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={oeffneNeue}>
            Neue Aufgabe
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <Filter />
      {!gefiltert && vorschlaege.length > 0 && (
        <section className="card" aria-labelledby="vorschlaege-heading">
          <h2 id="vorschlaege-heading">Vorschläge</h2>
          <Vorschlaege vorschlaege={vorschlaege} heute={heute} mitKunde />
        </section>
      )}
      <section className="card stack" aria-label={stand ? "Erledigte Aufgaben" : "Offene Aufgaben"}>
        {aufgaben.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>
            {gefiltert
              ? "Keine Aufgabe passt zu diesem Filter."
              : stand
                ? "Noch nichts abgehakt."
                : "Nichts offen. Aufgaben legst du hier an, am Kontakt oder direkt an einem Beleg."}
          </p>
        )}
        {stand ? (
          <AufgabenListe aufgaben={aufgaben} heute={heute} />
        ) : (
          nachAbschnitt(aufgaben, heute).map((gruppe) => (
            <div key={gruppe.abschnitt} className="aufgaben-abschnitt">
              <h2>{ABSCHNITTE[gruppe.abschnitt]}</h2>
              <AufgabenListe aufgaben={gruppe.aufgaben} heute={heute} />
            </div>
          ))
        )}
      </section>
      {offen && (
        <AufgabeDialog
          key={offen === "neu" ? "neu" : offen.id}
          aufgabe={offen === "neu" ? null : offen}
          onClose={zu}
          onGespeichert={async () => {
            await router.invalidate({ sync: true });
            setNotice({ tone: "ok", text: "Aufgabe gespeichert.", ruhig: true });
          }}
        />
      )}
    </>
  );
}

/** Neue oder in der Adresse genannte Aufgabe; Schließen nimmt sie aus der Adresse, damit derselbe Link sie wieder öffnet */
function useOffeneAufgabe() {
  const { aufgabe: id, neu } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const hole = useServerFn(holeAufgabe);
  const { notice, setNotice } = useAction();
  const [offen, setOffen] = useState<Aufgabe | "neu" | null>(null);
  useEffect(() => {
    if (neu) setOffen("neu");
    if (!id) return;
    hole({ data: id })
      .then((aufgabe) => (aufgabe ? setOffen(aufgabe) : setNotice({ tone: "info", text: "Diese Aufgabe gibt es nicht mehr." })))
      .catch(() => setNotice({ tone: "danger", text: "Die Aufgabe ließ sich nicht öffnen. Versuch es noch einmal." }));
  }, [id, neu, hole, setNotice]);
  function zu() {
    setOffen(null);
    if (id || neu) void navigate({ search: (s) => ({ ...s, aufgabe: undefined, neu: undefined }), replace: true, resetScroll: false });
  }
  return { notice, setNotice, offen, oeffneNeue: () => setOffen("neu"), zu };
}

function Filter() {
  const { aufgaben, zugaenge, tags: alleTags } = Route.useLoaderData();
  const { stand, wer, tags = [], suche } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const waehle = (neu: Partial<ReturnType<typeof Route.useSearch>>) => void navigate({ search: (s) => ({ ...s, ...neu }), replace: true, resetScroll: false });
  const [text, setText] = useTextInAdresse(suche, (wert) => waehle({ suche: wert }));
  const vergeben = alleTags.filter((tag) => tag.eintraege > 0).map(({ eintraege, ...tag }) => ({ ...tag, uses: eintraege }));
  const chip = (wert: "erledigt" | undefined, label: string) => (
    <button type="button" className={stand === wert ? "chip active" : "chip"} aria-pressed={stand === wert} onClick={() => waehle({ stand: wert })}>
      {label}
    </button>
  );
  return (
    <FilterLeiste label="Aufgaben filtern" zaehler={zaehlerText(aufgaben.length, aufgaben.length, ["Aufgabe", "Aufgaben"])}>
      <div className="chip-row">
        {chip(undefined, "Offen")}
        {chip("erledigt", "Erledigt")}
      </div>
      <FilterSuche label="Aufgaben durchsuchen" placeholder="Aufgabe oder Kontakt suchen" value={text} onChange={setText} maxLength={200} />
      {zugaenge.personen.length > 1 && (
        <Field label="Zuständig" hideLabel>
          {(control) => (
            <Select
              {...control}
              value={wer ?? ""}
              options={[
                { value: "", label: "Alle Zuständigen" },
                ...zugaenge.personen.map(({ id, name }) => ({ value: id, label: id === zugaenge.ich ? "Meine Aufgaben" : name })),
              ]}
              onChange={(id) => waehle({ wer: id || undefined })}
            />
          )}
        </Field>
      )}
      {vergeben.length > 0 && (
        <Field label="Tags" hideLabel>
          {(control) => (
            <TagCombobox {...control} filter tags={vergeben} value={tags} onChange={(namen) => waehle({ tags: namen.length > 0 ? namen : undefined })} />
          )}
        </Field>
      )}
    </FilterLeiste>
  );
}
