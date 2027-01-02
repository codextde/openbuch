import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute, useRouterState } from "@tanstack/react-router";
import { RechtLink, useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { z } from "zod/mini";
import { FORMAT_LABEL, type InvoiceFormat } from "../../../lib/invoice.ts";
import { getContacts } from "../../../server/functions/contacts.ts";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { Badge } from "../../../components/Status.tsx";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { Field } from "../../../components/Field.tsx";
import { TagList } from "../../../components/TagList.tsx";
import { TagCombobox } from "../../../components/TagCombobox.tsx";
import { suchziel } from "../../../lib/suchziel.ts";
import { tagIds, tagNames } from "../../../lib/tag-combobox.ts";
import { KontaktAuswahlLeiste } from "../../../components/kontakte/KontaktAuswahlLeiste.tsx";
import { type KontaktAuswahl, useKontaktAuswahl } from "../../../components/kontakte/use-kontakt-auswahl.ts";
import { KontaktVorschlaege } from "../../../components/kontakte/KontaktVorschlaege.tsx";
import { getKontaktVorschlaege } from "../../../server/functions/kontakt-vorschlaege.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import styles from "../../../styles/openbuch-kontakte.css?url";

/** Tags in der Adresse: `?tags=<id>,<id>`; was keine id ist, fällt weg */
const idsInAdresse = (tags: string | undefined) => (tags ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id));

export const Route = createFileRoute("/_app/kontakte/")({
  validateSearch: z.object({
    archiv: z.optional(z.boolean()),
    rolle: z.optional(z.enum(["kunde", "lieferant"])),
    suche: z.optional(textInAdresse(z.string())),
    /** Spaltenkopf sortiert; der Zustand steht im Link, damit er sich teilen lässt (#1112) */
    sort: z.optional(z.enum(["name", "email", "ort", "format"])),
    dir: z.optional(z.enum(["auf", "ab"])),
    /** Nur Kontakte mit einem dieser Tags (ODER, #2377); der Server filtert, darum lädt ein Wechsel neu */
    tags: z.optional(z.string()),
  }),
  loaderDeps: ({ search }) => ({
    archived: search.archiv ?? false,
    role: search.rolle,
    query: search.suche?.trim().slice(0, 100),
    tags: idsInAdresse(search.tags).slice(0, 50),
  }),
  loader: async ({ deps }) => {
    const [liste, vorschlaege] = await Promise.all([getContacts({ data: deps }), getKontaktVorschlaege()]);
    return { ...liste, vorschlaege };
  },
  head: () => ({ meta: [{ title: tabTitel("Kontakte") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ContactsPage,
});

const richtungText = (dir: "auf" | "ab") => (dir === "ab" ? "absteigend" : "aufsteigend");

/** Text der Spalte Rechnungsformat; die Sortierung nimmt denselben, damit die Liste so sortiert ist, wie sie aussieht */
const formatText = (c: { leitwegId: string | null; defaultFormat: InvoiceFormat | null }) =>
  c.leitwegId ? "XRechnung (Leitweg-ID)" : c.defaultFormat ? FORMAT_LABEL[c.defaultFormat] : "wie in den Einstellungen";

/** Merkmal hinter dem Namen: Jeder Kontakt hat mindestens eine Rolle, darum steht es in jeder Zeile (#4340) */
const rolleText = (c: { isCustomer: boolean; isSupplier: boolean }) =>
  c.isCustomer && c.isSupplier ? "Kunde und Lieferant" : c.isSupplier ? "Lieferant" : "Kunde";

const ROLE_FILTERS = [
  { label: "Alle", role: undefined },
  { label: "Kunden", role: "kunde" },
  { label: "Lieferanten", role: "lieferant" },
] as const;

type KontaktZeile = Awaited<ReturnType<typeof getContacts>>["contacts"][number];

function KontaktZellen({ contact }: { contact: KontaktZeile }) {
  return (
    <>
      <div style={{ minWidth: 0 }}>
        <span className="row-title">{contact.name}</span> <Badge>{rolleText(contact)}</Badge> {contact.archivedAt && <Badge>archiviert</Badge>}
        <TagList tags={contact.tags} row />
        {contact.kundennummer && (
          <span className="small muted mono" style={{ display: "block" }}>
            {contact.kundennummer}
          </span>
        )}
      </div>
      <div className="small muted ellipsis">
        {contact.email || "–"}
        {contact.telefon && <span style={{ display: "block" }}>{contact.telefon}</span>}
      </div>
      <div className="muted">{[contact.plz, contact.ort].filter(Boolean).join(" ") || "–"}</div>
      <div className="small muted">{formatText(contact)}</div>
    </>
  );
}

function KontaktTabelle({ auswahl }: { auswahl: KontaktAuswahl }) {
  const { contacts } = Route.useLoaderData();
  // Spaltenkopf sortiert: Ohne Auswahl nach Name aufsteigend, ein anderer Kopf aufsteigend, derselbe Kopf nochmal dreht die Richtung (#1112)
  const { sort = "name", dir = "auf" } = Route.useSearch();
  const richtung = dir === "auf" ? 1 : -1;
  const sorted = [...contacts].sort((a, b) => {
    switch (sort) {
      case "email":
        return richtung * (a.email ?? "").localeCompare(b.email ?? "", "de");
      case "ort":
        return richtung * [a.plz, a.ort].filter(Boolean).join(" ").localeCompare([b.plz, b.ort].filter(Boolean).join(" "), "de");
      case "format":
        return richtung * formatText(a).localeCompare(formatText(b), "de");
      default:
        return richtung * a.name.localeCompare(b.name, "de");
    }
  });
  const kopf = (feld: "name" | "email" | "ort" | "format", text: string) => {
    const aktiv = sort === feld;
    const naechste: "auf" | "ab" = aktiv && dir === "auf" ? "ab" : "auf";
    return (
      <Link from="/kontakte/" to="/kontakte" search={(prev) => ({ ...prev, sort: feld, dir: naechste })} className={aktiv ? "sort-head aktiv" : "sort-head"}>
        {text}
        <span className={aktiv ? "" : "muted"} aria-hidden="true">
          {aktiv ? (dir === "auf" ? " \u2191" : " \u2193") : " \u2195"}
        </span>
        {/* Die Richtung im Namen des Links wie in BankSortierKopf, ohne aria-label (siehe Belegliste) */}
        <span className="visually-hidden">{` ${richtungText(naechste)} sortieren${aktiv ? `, zurzeit ${richtungText(dir)} sortiert` : ""}`}</span>
      </Link>
    );
  };
  return (
    <div className="table">
      <div className={auswahl.an ? "table-row head contact-cols mit-wahl" : "table-row head contact-cols"}>
        {auswahl.an && <span />}
        {kopf("name", "Name")}
        {kopf("email", "E-Mail")}
        {kopf("ort", "Ort")}
        {kopf("format", "Rechnungsformat")}
      </div>
      {sorted.map((contact) =>
        auswahl.an ? (
          <label key={contact.id} className="table-row contact-cols mit-wahl">
            <input type="checkbox" className="row-check" checked={auswahl.ids.includes(contact.id)} onChange={() => auswahl.umschalten(contact.id)} />
            <KontaktZellen contact={contact} />
          </label>
        ) : (
          <Link key={contact.id} to="/kontakte/$id" params={{ id: contact.id }} className="table-row contact-cols">
            <KontaktZellen contact={contact} />
          </Link>
        ),
      )}
    </div>
  );
}

function KontaktFilter() {
  const { contacts, gesamt, tags } = Route.useLoaderData();
  const { archiv, rolle, suche, sort, dir, tags: tagsInAdresse } = Route.useSearch();
  // Bis die Liste neu geladen ist, gilt schon das Ziel der Navigation: Sonst ersetzte eine zweite Wahl die erste, und nach
  // Zurück während des Ladens bliebe die abgebrochene Wahl stehen
  const tagsZiel = useRouterState({ select: (state) => suchziel(state, tagsInAdresse ?? "", "tags") });
  const gewaehlt = tagNames(tags, idsInAdresse(tagsZiel));
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: (prev) => ({ ...prev, suche }), replace: true, resetScroll: false }));
  const anzahl = zaehlerText(contacts.length, gesamt, ["Kontakt", "Kontakte", "Kontakten"]);
  return (
    <FilterLeiste label="Kontakte filtern" zaehler={sort ? anzahl : `${anzahl}, nach Name ${richtungText(dir ?? "auf")}`}>
      <FilterSuche label="Kontakte durchsuchen" placeholder="Suchen: Name, Nummer, E-Mail, Telefon, Ort" value={query} onChange={setQuery} maxLength={100} />
      <nav aria-label="Rolle und Archivstatus" className="chip-row">
        {ROLE_FILTERS.map((f) => (
          <Link
            key={f.label}
            from="/kontakte/"
            to="/kontakte"
            activeOptions={{ explicitUndefined: true }}
            search={(prev) => ({ ...prev, suche: query || undefined, rolle: f.role })}
            className={rolle === f.role ? "chip active" : "chip"}
            aria-current={rolle === f.role ? "page" : undefined}
          >
            {f.label}
          </Link>
        ))}
        <Link
          from="/kontakte/"
          to="/kontakte"
          activeOptions={{ explicitUndefined: true }}
          search={(prev) => ({ ...prev, suche: query || undefined, archiv: archiv ? undefined : true })}
          className={archiv ? "chip active" : "chip"}
          aria-current={archiv ? "page" : undefined}
        >
          Archivierte zeigen
        </Link>
      </nav>
      {/* Wie eine Auswahl: nur Tags mit Kontakten, ein gewählter bleibt stehen (DESIGN.md › Filter über Listen) */}
      {(tags.some((tag) => tag.uses > 0) || gewaehlt.length > 0) && (
        <Field label="Tags" hideLabel className="filter-tags">
          {(control) => (
            <TagCombobox
              id={control.id}
              aria-describedby={control["aria-describedby"]}
              filter
              tags={tags}
              value={gewaehlt}
              onChange={(names) => {
                const ids = tagIds(tags, names);
                void navigate({
                  search: (prev) => ({ ...prev, suche: query || undefined, tags: ids.length > 0 ? ids.join(",") : undefined }),
                  resetScroll: false,
                });
              }}
            />
          )}
        </Field>
      )}
    </FilterLeiste>
  );
}

function KontakteLeer({ gesamt }: { gesamt: number }) {
  const { rolle, archiv, suche, sort, dir, tags } = Route.useSearch();
  if (rolle || archiv || suche || tags) {
    const text = suche
      ? `Kein Kontakt passt zu „${suche}“.`
      : tags
        ? "Kein Kontakt hat einen dieser Tags."
        : rolle
          ? `Keine ${rolle === "kunde" ? "Kunden" : "Lieferanten"}.`
          : "Keine Kontakte, auch keine archivierten.";
    return (
      <p className="muted" style={{ margin: 0 }}>
        {text}{" "}
        <Link to="/kontakte" search={{ sort, dir }}>
          Filter zurücksetzen
        </Link>
      </p>
    );
  }
  if (gesamt > 0)
    return (
      <p className="muted" style={{ margin: 0 }}>
        Alle Kontakte sind archiviert.{" "}
        <Link to="/kontakte" search={{ sort, dir, archiv: true }}>
          Archivierte zeigen
        </Link>
      </p>
    );
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>
        Hier stehen deine Kunden und Lieferanten.
      </p>
      <RechtLink to="/kontakte/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
        Neuer Kontakt
      </RechtLink>
    </>
  );
}

function ContactsPage() {
  const { contacts, gesamt, tags, vorschlaege } = Route.useLoaderData();
  const auswahl = useKontaktAuswahl(contacts);
  const gefiltert = contacts.length < gesamt;
  const pflegt = useRecht("kontakte");
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/kontakte")}</div>
          <h1>Kontakte</h1>
        </div>
        <div className="actions">
          {pflegt && contacts.length > 0 && !auswahl.an && (
            <button type="button" className="btn" onClick={() => auswahl.schalten(true)}>
              Auswählen
            </button>
          )}
          <RechtLink to="/kontakte/neu" className="btn btn-primary">
            Neuer Kontakt
          </RechtLink>
          <MoreActionsMenu
            label="Aktionen für Kontakte"
            items={[
              { key: "csv", label: "CSV importieren", icon: "upload", href: "/csv-import?art=kontakte" },
              { key: "telefonbuch", label: "Aus dem Telefonbuch", icon: "phone", href: "/kontakte/telefonbuch" },
              ...(["csv", "vcf"] as const).map((format) => ({
                key: `export-${format}`,
                label: format === "csv" ? "Als CSV speichern" : "Als vCard speichern",
                icon: "download" as const,
                hinweis: gefiltert ? `${contacts.length} von ${gesamt}, wie gefiltert` : undefined,
                disabled: auswahl.busy || contacts.length === 0,
                onSelect: () =>
                  auswahl.exportieren(
                    format,
                    contacts.map(({ id }) => id),
                  ),
              })),
              { key: "dubletten", label: "Dubletten zusammenführen", icon: "contacts", href: "/kontakte/zusammenfuehren" },
            ]}
          />
        </div>
      </div>
      <KontaktVorschlaege vorschlaege={vorschlaege} mitName />
      {gesamt > 0 && <KontaktFilter />}
      <section className="card" aria-label="Kontaktliste">
        {auswahl.an ? <KontaktAuswahlLeiste auswahl={auswahl} sichtbar={contacts} tags={tags} /> : <NoticeBanner notice={auswahl.notice} />}
        {contacts.length === 0 ? <KontakteLeer gesamt={gesamt} /> : <KontaktTabelle auswahl={auswahl} />}
      </section>
    </>
  );
}
