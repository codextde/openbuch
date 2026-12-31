import { belegartWorte, formatEuro } from "@haben/core";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useVorschauFenster, VorschauKnopf } from "../../../components/DokumentVorschau.tsx";
import { Icon, IconVorrat } from "../../../components/Icon.tsx";
import { InvoiceStatus } from "../../../components/InvoiceStatus.tsx";
import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { alsSerie } from "../../../openbuch/serien/menuepunkt.ts";
import { entwurfLoeschenPunkt, ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { rechnungBild } from "../../../lib/dokument-vorschau.ts";
import { formatDate } from "../../../lib/format.ts";
import { VARIANT_TITLE } from "../../../lib/invoice.ts";
import { rechnungsdateien } from "../../../lib/teilen.ts";
import { versandwegText } from "../../../lib/versandweg.ts";
import type { useArchivieren } from "../../../openbuch/belegarchiv/Archivieren.tsx";
import { ArchivMarke } from "../../../openbuch/belegarchiv/ArchivZeile.tsx";
import { RechnungFenster } from "./-rechnung-fenster.tsx";
import type { Rechnungszeile } from "./-rechnungsliste-daten.ts";

const route = getRouteApi("/_app/rechnungen/");

/** Was die Rolle an einer Zeile darf; ohne Aktion (null) fehlt der Punkt im Menü */
interface Zeilenaktionen {
  busy: boolean;
  onKopieren: ((id: string) => void) | null;
  archivPunkt: ReturnType<typeof useArchivieren>["punkt"];
  onLoeschen: ((invoice: Rechnungszeile) => void) | null;
}

/**
 * Menü ⋯ einer Zeile: Öffnen, Kopieren nur wo die Rechnung selbst „Kopieren“ anbietet (useInvoiceCopy), Archivieren, Entwurf löschen
 */
function rechnungMenue(
  invoice: Rechnungszeile,
  { onKopieren: duplizieren, onLoeschen: loeschen, archivPunkt }: Pick<Zeilenaktionen, "onKopieren" | "onLoeschen" | "archivPunkt">,
): ActionMenuItem[] {
  return [
    { key: "open", label: invoice.number ? "Öffnen" : "Entwurf öffnen", icon: "invoice", href: `/rechnungen/${invoice.id}` },
    ...(duplizieren && invoice.kind === "rechnung"
      ? [{ key: "duplicate", label: "Kopieren", icon: "plus" as const, onSelect: () => duplizieren(invoice.id) }]
      : []),
    ...(duplizieren ? alsSerie(invoice) : []),
    ...archivPunkt({ ...invoice, nummer: invoice.number }),
    ...(loeschen && !invoice.number ? [entwurfLoeschenPunkt(() => loeschen(invoice))] : []),
  ];
}

/** Per E-Mail aus Haben versendet oder von Hand als versendet markiert (#4488) */
function Versandzeichen({ invoice: { mailed, manualDispatch } }: { invoice: Rechnungszeile }) {
  const text = mailed ? "per E-Mail versendet" : manualDispatch && versandwegText(manualDispatch);
  if (!text) return null;
  return (
    <span className="small muted mail-mark" title={text}>
      <Icon name={mailed ? "mail" : "transfer"} size={14} />
      <span className="visually-hidden"> {text}</span>
    </span>
  );
}

/** Eine Rechnung der Liste: Vorschaubild, Angaben als Link zur Rechnung, Schnellaktionen */
function Zeile({
  invoice,
  onVorschau,
  busy,
  imArchiv,
  ...menue
}: Zeilenaktionen & { invoice: Rechnungszeile; imArchiv: boolean; onVorschau: ReturnType<typeof useVorschauFenster>["oeffnen"] }) {
  return (
    <div className="doc-wrap">
      <VorschauKnopf
        bild={rechnungBild(invoice.id, invoice.number)}
        name={`${invoice.customer}, ${invoice.number ?? "Entwurf"}`}
        onOeffnen={(knopf) => onVorschau(invoice.id, knopf)}
      />
      <Link to="/rechnungen/$id" params={{ id: invoice.id }} className="table-row invoice-cols">
        <div className="mono small">{invoice.number ?? "–"}</div>
        <div>
          {invoice.customer}
          {(invoice.variant ?? invoice.documentType) && (
            <span className="small muted" style={{ display: "block" }}>
              {invoice.variant ? VARIANT_TITLE[invoice.variant] : belegartWorte(invoice.documentType).wort}
            </span>
          )}
          {invoice.archiviert && !imArchiv && <ArchivMarke />}
        </div>
        <div className="muted small">{formatDate(invoice.issueDate)}</div>
        <div className="num">{formatEuro(invoice.gross)}</div>
        <div>
          <InvoiceStatus invoice={invoice} />
          <Versandzeichen invoice={invoice} />
        </div>
      </Link>
      <ZeilenAktionen
        name={`${invoice.number ?? "Entwurf"}, ${invoice.customer}`}
        pdfUrl={invoice.nurXml ? undefined : invoice.number ? `/api/rechnung/${invoice.id}/pdf` : `/api/entwurf/rechnung/${invoice.id}`}
        xmlUrl={invoice.nurXml ? `/api/rechnung/${invoice.id}/xml` : undefined}
        teilen={invoice.number ? rechnungsdateien(invoice) : undefined}
        busy={busy}
        items={rechnungMenue(invoice, menue)}
      />
    </div>
  );
}

/** Die Zeilen der Rechnungsliste mit dem Fenster dazu; `veraltet`, solange die Seite eine neue Auswahl lädt */
export function RechnungenTabelle({ rechnungen, veraltet, ...aktionen }: Zeilenaktionen & { rechnungen: Rechnungszeile[]; veraltet: boolean }) {
  const { user } = route.useRouteContext();
  const { archiv = false } = route.useSearch();
  const fenster = useVorschauFenster(rechnungen.map((invoice) => invoice.id));
  return (
    <IconVorrat namen={["download", "printer", "more"]}>
      <div className={veraltet ? "table veraltet" : "table"} aria-busy={veraltet || undefined}>
        <div className="table-row head invoice-cols">
          <div>Nummer</div>
          <div>Kunde</div>
          <div>Datum</div>
          <div className="num">Brutto</div>
          <div>Status</div>
        </div>
        {rechnungen.map((invoice) => (
          <Zeile key={invoice.id} invoice={invoice} imArchiv={archiv} onVorschau={fenster.oeffnen} {...aktionen} />
        ))}
        <RechnungFenster rechnungen={rechnungen} fenster={fenster} rolle={user.role} />
      </div>
    </IconVorrat>
  );
}
