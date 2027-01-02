import { ANTEIL_PLATZHALTER, ARBEITSKOSTEN_OPTIONEN, kostenPatch, type Kosten, type KostenWahl, kostenWahl } from "./ArbeitskostenField.tsx";
import {
  type Arbeitsanteil,
  arbeitskostenFelder,
  discountInput,
  amountError,
  LINE_DETAIL_MAX,
  parseUnitPrice,
  storedUnitPrice,
  unitPriceText,
  type UnitPrice,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ComponentProps, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { parseArbeitskosten } from "../lib/editor-lines.ts";
import { errorMessage } from "../lib/format.ts";
import type { Notice } from "../lib/use-action.ts";
import { ArtikelartFeld, ArtikelnummerFeld, EinkaufspreisFeld, GtinFeld, NullsteuerFeld } from "../openbuch/artikel/Artikelfelder.tsx";
import { type Stammfelder, useStammfelder } from "../openbuch/artikel/stammfelder.ts";
import { saveArticle, type getArticles } from "../server/functions/articles.ts";
import type { ArticleOption } from "./ArticleCombobox.tsx";
import { FormattedTextarea } from "./FormattedTextarea.tsx";
import { unitOptions } from "../lib/units.ts";
import { Accordion } from "./Accordion.tsx";
import { type ArticleImageDraft, ArticleImageField, imageInput } from "./ArticleImageField.tsx";
import { ArticleDiscountFields, type DiscountRow, parseArticleDiscounts } from "./ArticleDiscountFields.tsx";
import { ArticleRequiredFields, parseRequiredFields, requiredFieldRows } from "./ArticleRequiredFields.tsx";
import type { ContactChoice } from "./ContactCombobox.tsx";
import { Field } from "./Field.tsx";

type Article = Awaited<ReturnType<typeof getArticles>>[number];

/** Vorbelegung eines neuen Artikels, wenn er aus einer Position entsteht */
export type ArticlePrefill = Partial<
  Pick<Article, "description" | "detail" | "number" | "unit" | "unitPrice" | "unitPriceExact" | "taxRate" | "priceIncludesTax" | "requiredFields"> &
    Pick<Article, "descriptionEn" | "detailEn" | "note" | "kind" | "gtin" | "purchasePriceExact" | "zeroTax"> &
    Kosten
>;

const RATES = [
  [1900, "19 %"],
  [700, "7 %"],
  [0, "0 %"],
] as const;

function articleValues(form: FormData, price: UnitPrice, kosten: { arbeitskosten: boolean; arbeitsanteil: Arbeitsanteil | null }, requiredFields: string[]) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  return {
    number: text("number"),
    description: text("description"),
    detail: text("detail"),
    descriptionEn: text("descriptionEn"),
    detailEn: text("detailEn"),
    unit: text("unit"),
    ...storedUnitPrice(price),
    taxRate: Number(text("taxRate")) as 1900 | 700 | 0,
    priceIncludesTax: text("priceMode") === "brutto",
    ...kosten,
    note: text("note"),
    requiredFields,
  };
}

function startKosten(article: Article | null, prefill: ArticlePrefill | undefined): Kosten {
  if (!article) return { arbeitskosten: prefill?.arbeitskosten ?? false, arbeitsanteil: prefill?.arbeitsanteil ?? null };
  const { arbeitskosten, arbeitsanteil } = arbeitskostenFelder(article);
  return { arbeitskosten, arbeitsanteil: arbeitsanteil && discountInput(arbeitsanteil) };
}

export function ArticleForm({
  article,
  customers,
  prefill,
  inDialog = false,
  units = [],
  onDone,
}: {
  article: Article | null;
  customers?: ContactChoice[];
  prefill?: ArticlePrefill;
  /** Im Dialog steht der Titel im Dialogkopf und die Knöpfe stehen im Fuß */
  inDialog?: boolean;
  /** Eigene Einheiten (#748) neben den festen */
  units?: readonly string[];
  onDone: (notice: Notice, saved?: ArticleOption) => void;
}) {
  // Das Formular steht auch im Dialog über dem Rechnungseditor, feste IDs wären dort doppelt
  const router = useRouter();
  const save = useServerFn(saveArticle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = article ?? prefill;
  useFokusNachSperre(busy);
  const [rows, setRows] = useState<DiscountRow[]>(() =>
    (article?.discounts ?? []).map(({ contactId, discount, ...rest }) => ({ key: contactId, contactId, text: discountInput(discount), ...rest })),
  );
  const [required, setRequired] = useState(() => requiredFieldRows(initial?.requiredFields));
  const [open, setOpen] = useState({ pflichtfelder: required.length > 0, rabatte: rows.length > 0 });
  const [number, setNumber] = useState(initial?.number ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [priceText, setPriceText] = useState(initial?.unitPrice === undefined ? "" : unitPriceText({ unitPrice: 0, ...initial }));
  const price = parseUnitPrice(priceText);
  const stamm = useStammfelder(initial);
  const [steuer, setSteuer] = useState({ taxRate: initial?.taxRate ?? 1900, brutto: initial?.priceIncludesTax ?? false });
  const { discounts, errors } = parseArticleDiscounts(rows, price);
  const { requiredFields, errors: requiredErrors } = parseRequiredFields(required);
  const mitPflichtfeldern = required.length > 0;
  const [kosten, setKosten] = useState<Kosten>(() => startKosten(article, prefill));
  const [image, setImage] = useState<ArticleImageDraft>({ entfernt: false, fehler: null });
  const { fehler: anteilFehler, ...kostenWerte } = parseArbeitskosten({ ...kosten, unitPrice: priceText });
  const check = useSubmitCheck<string>({
    description: description.trim() ? null : "Gib eine Bezeichnung ein.",
    price: price === null ? amountError("den Preis", 12_050) : null,
    number: mitPflichtfeldern && !number.trim() ? "Gib eine Artikelnummer ein: An ihr erkennt Haben die Positionen, die nach den Pflichtfeldern fragen." : null,
    ...requiredErrors,
    gtin: stamm.fehler.gtin,
    einkauf: stamm.fehler.einkauf,
    arbeitsanteil: anteilFehler,
    image: image.fehler,
    ...errors,
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    // Ein Fehler im zugeklappten Abschnitt bekäme keinen Fokus
    setOpen((prev) => ({
      pflichtfelder: prev.pflichtfelder || Object.values(requiredErrors).some(Boolean),
      rabatte: prev.rabatte || Object.keys(errors).length > 0,
    }));
    if (!check.check() || price === null) return;
    setBusy(true);
    try {
      const values = { ...articleValues(form, price, kostenWerte, requiredFields), ...stamm.werte };
      const saved = await save({ data: { id: article?.id ?? null, article: values, discounts, image: imageInput(image) } });
      await router.invalidate();
      onDone({ tone: "ok", text: article ? "Artikel gespeichert." : "Artikel angelegt." }, { ...values, ...saved });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <fieldset className="fieldset-plain stack" disabled={busy}>
      <div className="form-row cols-2">
        <ArtikelartFeld felder={stamm} />
        <ArticleTextFields initial={initial} description={description} onDescription={setDescription} error={check.error("description")} />
        <ArtikelnummerFeld value={number} onChange={setNumber} neu={!article} pflicht={mitPflichtfeldern} error={check.error("number")} />
        <GtinFeld felder={stamm} error={check.error("gtin")} />
        <ArticlePriceFields
          initial={initial}
          units={units}
          stamm={stamm}
          steuer={steuer}
          onSteuer={setSteuer}
          priceText={priceText}
          onPrice={setPriceText}
          error={check.error("price")}
        >
          {steuer.taxRate === 0 && <NullsteuerFeld felder={stamm} />}
          <EinkaufspreisFeld felder={stamm} preis={price} steuer={steuer.taxRate} brutto={steuer.brutto} error={check.error("einkauf")} />
        </ArticlePriceFields>
        <ArticleKosten kosten={kosten} onChange={setKosten} error={check.error("arbeitsanteil")} />
        <ArticleImageField sha256={article?.imageSha256 ?? null} draft={image} onChange={setImage} error={check.error("image")} />
        <Field label="Interne Notiz (optional)" style={{ gridColumn: "1 / -1" }}>
          {(control) => <input {...control} name="note" defaultValue={initial?.note ?? ""} maxLength={1000} />}
        </Field>
      </div>
      <ArticleAbschnitte
        pflichtfelder={{ rows: required, onChange: setRequired }}
        rabatte={customers && { rows, onChange: setRows, customers }}
        error={check.error}
        open={open}
        setOpen={setOpen}
      />
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
    </fieldset>
  );
  const buttons = (
    <>
      <button type="button" className="btn" onClick={() => onDone(null)}>
        Abbrechen
      </button>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {article ? "Speichern" : "Anlegen"}
      </button>
    </>
  );
  const name = article ? "Artikel bearbeiten" : "Neuer Artikel";

  if (inDialog) {
    return (
      <form ref={check.form} noValidate onSubmit={onSubmit} aria-label={name}>
        {fields}
        <div className="actions">{buttons}</div>
      </form>
    );
  }
  return (
    <form className="card" ref={check.form} noValidate onSubmit={onSubmit} aria-label={name}>
      <h2 style={{ margin: 0, fontSize: 16 }}>{name}</h2>
      {fields}
      <div className="actions">{buttons}</div>
    </form>
  );
}

interface Aufgeklappt {
  pflichtfelder: boolean;
  rabatte: boolean;
}

/** Zugeklappt, solange leer: Pflichtfelder und Rabatte je Kunde */
function ArticleAbschnitte({
  pflichtfelder,
  rabatte,
  error,
  open,
  setOpen,
}: {
  pflichtfelder: Pick<ComponentProps<typeof ArticleRequiredFields>, "rows" | "onChange">;
  /** Fehlt im Dialog über dem Editor */
  rabatte: Pick<ComponentProps<typeof ArticleDiscountFields>, "rows" | "onChange" | "customers"> | undefined;
  error: (key: string) => string | undefined;
  open: Aufgeklappt;
  setOpen: Dispatch<SetStateAction<Aufgeklappt>>;
}) {
  const abschnitt = (name: keyof Aufgeklappt) => ({ error, offen: open[name], onOffen: (offen: boolean) => setOpen((prev) => ({ ...prev, [name]: offen })) });
  return (
    <Accordion inKarte>
      <ArticleRequiredFields {...pflichtfelder} {...abschnitt("pflichtfelder")} />
      {rabatte && <ArticleDiscountFields {...rabatte} {...abschnitt("rabatte")} />}
    </Accordion>
  );
}

/** Vorgabe für § 35a EStG in der Position, bei „Teils Arbeit“ mit dem Anteil (#3620) */
function ArticleKosten({ kosten, onChange, error }: { kosten: Kosten; onChange: (kosten: Kosten) => void; error: string | undefined }) {
  const wahl = kostenWahl(kosten);
  return (
    <>
      <Field
        label="Kosten für § 35a EStG"
        hint="Arbeit, Maschinen und Fahrt kann ein Privatkunde als Handwerkerleistung oder haushaltsnahe Dienstleistung absetzen. Haben nennt ihren Anteil unter den Summen, wenn du ihn in der Rechnung einschaltest."
        style={{ gridColumn: "1 / -1" }}
      >
        {(control) => (
          <select {...control} value={wahl} onChange={(event) => onChange(kostenPatch(event.target.value as KostenWahl))}>
            {ARBEITSKOSTEN_OPTIONEN.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {wahl === "teils" && (
        <Field
          label="Arbeitsanteil"
          hint="In Prozent oder als Betrag je Einheit, netto oder brutto wie der Preis."
          error={error}
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <input
              {...control}
              value={kosten.arbeitsanteil ?? ""}
              onChange={(event) => onChange({ ...kosten, arbeitsanteil: event.target.value })}
              placeholder={ANTEIL_PLATZHALTER}
              autoComplete="off"
            />
          )}
        </Field>
      )}
    </>
  );
}

/** Bezeichnung und Text der Position, dazu beides für Belege auf Englisch (#2150) */
function ArticleTextFields({
  initial,
  description,
  onDescription,
  error,
}: {
  initial: ArticlePrefill | Article | null | undefined;
  description: string;
  onDescription: (value: string) => void;
  error: string | undefined;
}) {
  return (
    <>
      <Field label="Bezeichnung" error={error} hint="So steht die Position auf Rechnung und Angebot, in einer Zeile." style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <input
            {...control}
            name="description"
            value={description}
            onChange={(event) => onDescription(event.target.value)}
            maxLength={500}
            required
            autoFocus
          />
        )}
      </Field>
      <Field label="Text zur Position (optional)" hint="Mehrzeilig darunter, etwa Leistungsumfang oder Konditionen." style={{ gridColumn: "1 / -1" }}>
        {(control) => <FormattedTextarea {...control} name="detail" rows={3} defaultValue={initial?.detail ?? ""} maxLength={LINE_DETAIL_MAX} />}
      </Field>
      <Field label="Auf Englisch (optional)" hint="Bezeichnung in Rechnungen und Angeboten auf Englisch. Leer: die deutsche." style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} name="descriptionEn" lang="en" defaultValue={initial?.descriptionEn ?? ""} maxLength={500} />}
      </Field>
      <Field label="Englischer Text (optional)" hint="Leer: der deutsche Text zur Position." style={{ gridColumn: "1 / -1" }}>
        {(control) => <FormattedTextarea {...control} name="detailEn" lang="en" rows={3} defaultValue={initial?.detailEn ?? ""} maxLength={LINE_DETAIL_MAX} />}
      </Field>
    </>
  );
}

/** Einheit, Preis und Steuer des Artikels */
function ArticlePriceFields({
  initial,
  units,
  stamm,
  steuer,
  onSteuer,
  priceText,
  onPrice,
  error,
  children,
}: {
  initial: ArticlePrefill | Article | null | undefined;
  units: readonly string[];
  stamm: Stammfelder;
  steuer: { taxRate: number; brutto: boolean };
  onSteuer: (steuer: { taxRate: number; brutto: boolean }) => void;
  priceText: string;
  onPrice: (value: string) => void;
  error: string | undefined;
  /** Einkaufspreis neben dem Steuersatz */
  children: ReactNode;
}) {
  return (
    <>
      <Field label="Einheit">
        {(control) => (
          <select {...control} name="unit" value={stamm.unit} onChange={(e) => stamm.setEinheit(e.target.value)}>
            {unitOptions(units, initial?.unit).map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Preis (€)" error={error}>
        {(control) => (
          <input {...control} name="unitPrice" inputMode="decimal" value={priceText} onChange={(e) => onPrice(e.target.value)} placeholder="0,00" required />
        )}
      </Field>
      <Field label="Umsatzsteuer">
        {(control) => (
          <select {...control} name="taxRate" value={String(steuer.taxRate)} onChange={(e) => onSteuer({ ...steuer, taxRate: Number(e.target.value) })}>
            {RATES.map(([rate, label]) => (
              <option key={rate} value={rate}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {children}
      <Field label="Preis ist" hint="Passt das nicht zur Rechnung, rechnet Haben den Preis beim Einfügen um." style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <select
            {...control}
            name="priceMode"
            value={steuer.brutto ? "brutto" : "netto"}
            onChange={(e) => onSteuer({ ...steuer, brutto: e.target.value === "brutto" })}
          >
            <option value="netto">netto, zuzüglich Umsatzsteuer</option>
            <option value="brutto">brutto, inklusive Umsatzsteuer</option>
          </select>
        )}
      </Field>
    </>
  );
}
