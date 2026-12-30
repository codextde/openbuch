import { tabTitel } from "../../lib/tab-titel.ts";
import { germanDay, wirtschaftsjahrZu } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import { FilePicker } from "../../components/FilePicker.tsx";
import { csvImportNotice } from "../../components/CsvImportNotice.ts";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { csvImportFehlerFn, previewCsvImportFn, runCsvImportFn } from "../../server/functions/csv-import.ts";
import { getFastbillArticlesCsv } from "../../server/functions/fastbill.ts";
import styles from "../../styles/auswertungen.css?url";
import { Field } from "../../components/Field.tsx";
import { CsvExistingArticleMode, type ExistingArticleMode } from "../../components/CsvExistingArticleMode.tsx";
import type { Choices } from "../../components/CsvNameChoice.tsx";
import { type Preview, PreviewCard } from "../../components/CsvPreviewCard.tsx";
import { AnlageDatumFeld } from "../../components/AnlageDatumFeld.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { CsvVorlage, VorhandeneKontakteFeld, type VorhandeneKontakte } from "../../components/kontakte/CsvImportZusatz.tsx";
import { saveBase64File } from "../../lib/download.ts";
import zusatzStyles from "../../styles/openbuch-kontakte.css?url";

type Kind = "kontakte" | "artikel" | "anlagen" | "mitarbeiter";
type ImportResult = Awaited<ReturnType<typeof runCsvImportFn>>;
type Settings = {
  encoding: "auto" | "utf-8" | "windows-1252";
  delimiter: "auto" | ";" | "," | "\t";
  stichtag: string;
  existingArticles: ExistingArticleMode;
  existingContacts: VorhandeneKontakte;
};

export const Route = createFileRoute("/_app/csv-import")({
  // quelle=fastbill: Artikel aus dem Umzug aus FastBill statt aus einer Datei (docs/fastbill.md#artikel)
  validateSearch: z.object({
    art: z.optional(z.enum(["kontakte", "artikel", "anlagen", "mitarbeiter"])),
    quelle: z.optional(z.enum(["fastbill"])),
    stichtag: z.optional(z.iso.date()),
  }),
  head: () => ({
    meta: [{ title: tabTitel("CSV-Import") }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "stylesheet", href: zusatzStyles },
    ],
  }),
  component: CsvImportPage,
});

const KINDS: { kind: Kind; label: string; list: "/kontakte" | "/artikel" | "/anlagen" | "/lohn"; back: string; singular: string; plural: string }[] = [
  { kind: "kontakte", label: "Kontakte", list: "/kontakte", back: "Zu den Kontakten", singular: "Kontakt", plural: "Kontakte" },
  { kind: "artikel", label: "Artikel", list: "/artikel", back: "Zum Artikelkatalog", singular: "Artikel", plural: "Artikel" },
  { kind: "anlagen", label: "Anlagen", list: "/anlagen", back: "Zum Anlagenverzeichnis", singular: "Anlage", plural: "Anlagen" },
  { kind: "mitarbeiter", label: "Mitarbeiter", list: "/lohn", back: "Zum Lohn", singular: "Person", plural: "Personen" },
];

const INTRO: Record<Kind, string> = {
  kontakte:
    "Kunden und Lieferanten aus einer Liste übernehmen, etwa aus dem Kontakt-Export von Lexware Office oder aus Excel, auch Debitoren und Kreditoren aus einem DATEV-Export (EXTF_GP_Stamm). Ohne Kundennummer vergibt Haben die nächste, wenn in den Einstellungen ein Format steht.",
  artikel: "Artikel und Leistungen mit Preis, Einheit und Steuersatz übernehmen, etwa aus „Produkte und Services“ von Lexware Office.",
  anlagen:
    "Anlagen aus der bisherigen Buchhaltung mit dem Restbuchwert zum Vortag übernehmen, wie unter „Anlage übernehmen“. Der Import bucht nichts; die Eröffnung bucht Haben mit der ersten AfA.",
  mitarbeiter:
    "Stammdaten aus dem bisherigen Lohnprogramm übernehmen: Person, Beschäftigung, Steuermerkmale und Versicherung. Leg vorher die Krankenkassen unter Personal › Krankenkassen an, von dort kommen die Beitragssätze.",
};

function CsvImportPage() {
  const { art, quelle, stichtag } = Route.useSearch();
  const kind: Kind = art ?? "kontakte";
  const meta = KINDS.find((k) => k.kind === kind)!;
  const initialCutoff = kind === "anlagen" ? stichtag : undefined;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to={meta.list}>{meta.label}</Link> › Import
          </div>
          <h1>CSV-Import</h1>
        </div>
      </div>
      {/* Reiter: Jede Art hat eigene Spalten, eine eigene Vorschau und eine eigene Adresse (DESIGN.md › Filter über Listen) */}
      <nav className="tabs" aria-label="Was importieren">
        {KINDS.map((k) => (
          <Link
            key={k.kind}
            to="/csv-import"
            search={{ art: k.kind }}
            activeProps={{}}
            className={k.kind === kind ? "tab active" : "tab"}
            aria-current={k.kind === kind ? "page" : undefined}
          >
            {k.label}
          </Link>
        ))}
      </nav>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        {INTRO[kind]}
      </p>
      {/* Neu aufbauen beim Wechsel der Art: Zuordnung und Vorschau gehören zur Art */}
      <CsvImport key={`${kind}:${initialCutoff ?? ""}`} kind={kind} fastbill={kind === "artikel" && quelle === "fastbill"} initialCutoff={initialCutoff} />
    </>
  );
}

function CsvImport({ kind, fastbill, initialCutoff }: { kind: Kind; fastbill: boolean; initialCutoff: string | undefined }) {
  const meta = KINDS.find((k) => k.kind === kind)!;
  const { wirtschaftsjahrBeginn } = Route.useRouteContext();
  const previewFn = useServerFn(previewCsvImportFn);
  const importFn = useServerFn(runCsvImportFn);
  const errorsFn = useServerFn(csvImportFehlerFn);
  const fastbillFn = useServerFn(getFastbillArticlesCsv);
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [settings, setSettings] = useState<Settings>({
    encoding: "auto",
    delimiter: "auto",
    // Vorgabe: Beginn des laufenden Wirtschaftsjahres (#2880)
    stichtag: initialCutoff ?? wirtschaftsjahrZu(germanDay(), { beginnMonat: wirtschaftsjahrBeginn }).von,
    existingArticles: "ueberspringen",
    existingContacts: "ueberspringen",
  });
  // Antwort auf die Frage in der Vorschau; gilt für die gewählte Datei
  const [createUnits, setCreateUnits] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  // Je Vorschlag aus DATEV-Stammdaten (erste Zeile) und je Kontakt mit gleicher E-Mail-Adresse die Wahl; fehlt die Zeile, wird sie übersprungen
  const [choices, setChoices] = useState<Choices>(new Map());
  const { busy, notice, setNotice, run } = useAction();
  // Die Vorschau gilt nur für die Einstellungen, mit denen sie gerechnet ist; der Import schickt die aktuellen
  const changeSettings = (patch: Partial<Settings>) => {
    setSettings({ ...settings, ...patch });
    setPreview(null);
  };

  const send = <T,>(fn: (input: { data: FormData }) => Promise<T>, chosen: File, mapping: Record<string, number | null> | null, units = createUnits) => {
    const form = new FormData();
    form.set("file", chosen);
    const options = {
      kind,
      encoding: settings.encoding,
      delimiter: settings.delimiter,
      mapping,
      stichtag: kind === "anlagen" ? settings.stichtag : null,
      confirm: [...choices].flatMap(([line, choice]) => (choice === "zuordnen" ? [line] : [])),
      createNew: [...choices].flatMap(([line, choice]) => (choice === "neu" ? [line] : [])),
      existingArticles: settings.existingArticles,
      existingContacts: settings.existingContacts,
      createUnits: units,
    };
    form.set("options", JSON.stringify(options));
    return fn({ data: form });
  };

  const showPreview = (chosen: File, mapping: Record<string, number | null> | null, units = createUnits) =>
    void run(async () => {
      setPreview(await send(previewFn, chosen, mapping, units));
      setChoices(new Map());
      setCreateUnits(units);
    });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const chosen = fileRef.current?.files?.[0] ?? null;
    if (!chosen) {
      setNotice({ tone: "danger", text: "Wähle zuerst eine CSV-Datei." });
      return;
    }
    setFile(chosen);
    showPreview(chosen, null, false);
  };

  // Die CSV aus FastBill geht wie eine gewählte Datei durch Vorschau und Import
  const onFastbill = () =>
    void run(async () => {
      const { csv, filename, count } = await fastbillFn();
      const chosen = new File([csv], filename, { type: "text/csv" });
      setFile(chosen);
      setPreview(await send(previewFn, chosen, null, false));
      setChoices(new Map());
      setCreateUnits(false);
      setNotice({ tone: "info", text: `${count} Artikel aus FastBill geholt. Prüf die Vorschau; übernommen wird erst mit dem Knopf darunter.` });
    });

  const onImport = () => {
    if (!file || !preview) return;
    void run(async () => {
      const result: ImportResult = await send(importFn, file, preview.mapping);
      setPreview(null);
      setNotice({
        tone: "ok",
        text: csvImportNotice(result, meta),
      });
    });
  };

  return (
    <div className="stack">
      <form noValidate className="card stack" onSubmit={nachPruefung(onSubmit)} aria-labelledby="csv-file-heading">
        <h2 id="csv-file-heading">Datei</h2>
        <div className="form-grid">
          <Field label="CSV-Datei" hint="Bis 5 MB und 5.000 Zeilen, erste Zeile mit den Spaltennamen." style={{ gridColumn: "1 / -1" }}>
            {(control) => <FilePicker {...control} inputRef={fileRef} name="file" accept=".csv,.txt,text/csv" required />}
          </Field>
          <Field label="Trennzeichen">
            {(control) => (
              <select {...control} value={settings.delimiter} onChange={(e) => changeSettings({ delimiter: e.target.value as Settings["delimiter"] })}>
                <option value="auto">Automatisch erkennen</option>
                <option value=";">Semikolon</option>
                <option value=",">Komma</option>
                <option value={"\t"}>Tabulator</option>
              </select>
            )}
          </Field>
          <Field label="Kodierung">
            {(control) => (
              <select {...control} value={settings.encoding} onChange={(e) => changeSettings({ encoding: e.target.value as Settings["encoding"] })}>
                <option value="auto">Automatisch erkennen</option>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252 (Excel unter Windows)</option>
              </select>
            )}
          </Field>
          {kind === "anlagen" && (
            <Field label="Erster Tag in Haben" hint="Ein Monatserster, in der Regel der 01.01. des ersten Jahres in Haben; Restbuchwert zum Vortag.">
              {(control) => <AnlageDatumFeld {...control} value={settings.stichtag} required onChange={(wert) => changeSettings({ stichtag: wert })} />}
            </Field>
          )}
          {kind === "artikel" && (
            <CsvExistingArticleMode value={settings.existingArticles} onChange={(existingArticles) => changeSettings({ existingArticles })} />
          )}
          {kind === "kontakte" && (
            <VorhandeneKontakteFeld value={settings.existingContacts} onChange={(existingContacts) => changeSettings({ existingContacts })} />
          )}
        </div>
        {fastbill && (
          <p className="muted small" style={{ margin: 0 }}>
            Statt einer Datei: „Aus FastBill holen“ ruft den Artikelkatalog mit dem API-Schlüssel aus dem Umzug ab, je 100 Artikel eine Anfrage.
          </p>
        )}
        <CsvVorlage art={kind} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Vorschau
          </button>
          {fastbill && (
            <button type="button" className="btn" disabled={busy} onClick={onFastbill}>
              Aus FastBill holen
            </button>
          )}
        </div>
      </form>
      <NoticeBanner notice={notice} />
      {preview && file && (
        <>
          {preview.source === "csv" && (
            <MappingCard key={`${kind} ${preview.header.join()}`} preview={preview} busy={busy} onChange={(mapping) => showPreview(file, mapping)} />
          )}
          <PreviewCard
            preview={preview}
            busy={busy}
            meta={meta}
            onImport={onImport}
            choices={choices}
            onChoose={setChoices}
            onCreateUnits={() => showPreview(file, preview.mapping, true)}
            onErrors={() => void run(async () => saveBase64File(await send(errorsFn, file, preview.mapping), "text/csv;charset=utf-8"))}
          />
        </>
      )}
    </div>
  );
}

/** Ab so vielen Feldern ohne Spalte stehen sie zugeklappt darunter: Kontakte kennen gut 40, die meisten Dateien wenige davon */
const VIELE_OHNE_SPALTE = 9;

function MappingCard({ preview, busy, onChange }: { preview: Preview; busy: boolean; onChange: (mapping: Record<string, number | null>) => void }) {
  // Beim ersten Anzeigen festgelegt, damit ein Feld nicht beim Zuordnen den Platz wechselt
  const [ohneSpalte] = useState(() => new Set(preview.fields.filter((f) => preview.mapping[f.key] == null).map((f) => f.key)));
  const [offen, setOffen] = useState(preview.problem !== null);
  const zugeklappt = ohneSpalte.size > VIELE_OHNE_SPALTE ? ohneSpalte : new Set<string>();
  const ohneFeld = preview.header.filter((name, index) => name && !Object.values(preview.mapping).includes(index));
  const felder = (fields: Preview["fields"]) => (
    <div className="form-grid">
      {fields.map((field) => (
        <Field label={field.label} hint={field.hint && field.hint} key={field.key}>
          {(control) => (
            <select
              {...control}
              value={preview.mapping[field.key] ?? ""}
              disabled={busy}
              onChange={(e) => onChange({ ...preview.mapping, [field.key]: e.target.value === "" ? null : Number(e.target.value) })}
            >
              <option value="">– nicht übernehmen –</option>
              {preview.header.map((name, index) => (
                <option key={index} value={index}>
                  {name || `Spalte ${index + 1}`}
                </option>
              ))}
            </select>
          )}
        </Field>
      ))}
    </div>
  );
  return (
    <section className="card stack" aria-labelledby="csv-mapping-heading">
      <h2 id="csv-mapping-heading">Spalten zuordnen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Erkannt: {preview.encoding}, {preview.delimiter}, {preview.header.length} Spalten. Haben schlägt die Zuordnung nach den Spaltennamen vor; ändere sie
        hier, die Vorschau rechnet neu.
        {ohneFeld.length > 0 && ` Nicht übernommen: ${ohneFeld.join(", ")}.`}
      </p>
      {felder(preview.fields.filter((f) => !zugeklappt.has(f.key)))}
      {zugeklappt.size > 0 && (
        <EinklappAbschnitt id="csv-weitere-felder" titel="Weitere Felder" kurz={`${zugeklappt.size} ohne Spalte in der Datei`} offen={offen} onOffen={setOffen}>
          {felder(preview.fields.filter((f) => zugeklappt.has(f.key)))}
        </EinklappAbschnitt>
      )}
    </section>
  );
}
