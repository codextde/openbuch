import { and, asc, desc, gt, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { buchungstext, PROTOKOLL_MIT_WERTEN, protokollBereich, protokollSichtbar, type Sicht, VOLLE_SICHT } from "../../rechte/sicht.ts";
import { chainHead, formatPruefwert } from "../auswertungen/index.ts";
import { BOM, csvLine, iso, json } from "./csv.ts";
import { type Abschnitt, berlinEnde, tagesbeginn, yearStart } from "./jahr.ts";

// Änderungsprotokoll des Jahresarchivs: audit.csv ohne Geheimnisse und der Prüfwert der Hash-Kette

const encoder = new TextEncoder();

/** Felder, die nie ins Archiv dürfen (das Audit-Log früher Versionen enthielt sie noch) */
const SECRET_KEYS = new Set(["ciphertext", "pin_ciphertext", "calendar_token_hash", "backup_codes_ciphertext", "used_totp_hashes"]);

const UNTERLAGE = ["label", "filename", "sha256", "size", "audit_zufall"] as const;

/**
 * Die Steuerberatung lädt das Archiv herunter und sieht Notizen am Kontakt (#2378), Unterlagen an Kontakt (#4066) und
 * Darlehen (#325), interne Kommentare, Aufgaben und die Angaben zu Mitarbeitern und ihren Kindern nicht; was darin steht,
 * bleibt im Audit-Log. Auch Prüfsumme und Größe der Datei fehlen, und der Zufallswert, ohne den sich der Inhalt nicht am Hash
 * der Zeile prüfen lässt.
 */
const OWNER_ONLY: Record<string, readonly string[]> = {
  contact_notes: ["text", "audit_zufall"],
  contact_files: UNTERLAGE,
  loan_files: UNTERLAGE,
  openbuch_posten_dateien: UNTERLAGE,
  openbuch_mitarbeiter: ["angaben"],
  openbuch_abwesenheiten: ["notiz", "angaben"],
  openbuch_krankmeldungen: ["notiz"],
  openbuch_personalakte: ["bezeichnung", "papierkorb_grund", "aenderung_grund", ...UNTERLAGE],
  openbuch_personalakte_vermerke: ["notiz"],
  openbuch_personalakte_zugriffe: ["gegenstand"],
  openbuch_kommentare: ["text", "audit_zufall"],
  openbuch_aufgaben: ["titel", "text", "audit_zufall"],
};

/**
 * Tabellen, deren Werte die Steuerberatung im Änderungsprotokoll sieht: Buchhaltung und Stammdaten, die auch sonst in ihrem
 * Archiv stehen. Eine neue Tabelle fehlt hier zunächst und bleibt damit ohne Werte. Nicht aufnehmen: Einstellungen, Zugänge,
 * Lohn, Angebote und was zu Rechnungsentwürfen gehört (`invoice_lines`, `invoice_attachments`; die Positionen stehen in der PDF).
 */
const FUER_STEUERBERATUNG = new Set([
  ...["accounting_transitions", "allocation_files", "allocation_notes", "allocations", "app_versions", "asset_depreciations", "assets"],
  ...["bank_accounts", "bank_duplicate_decisions", "bank_import_transactions", "bank_imports", "bank_manual_entries", "bank_manual_entry_references"],
  ...["bank_neutralizations", "bank_opening_balances", "bank_statement_cancellations", "bank_statement_transactions", "bank_statements"],
  ...["bank_transactions", "betriebe", "cash_entries", "cash_entry_files", "company", "contact_notes", "contact_versions", "contacts", "cost_centers"],
  ...["datev_bookings", "datev_personenkonten", "document_amounts", "document_cancellations", "document_settlements", "document_splits", "documents"],
  ...["dunnings", "exchange_rates", "input_tax_adjustments", "invoice_post_attachments", "invoice_settlements", "invoices", "journal_entries"],
  ...["journal_umstellung", "kleinunternehmer_changes", "own_accounts", "pauschalen", "reserved_ledger_accounts", "seal_formats", "seals"],
  ...["vat_extensions", "vat_frequencies", "vat_items_since", "vat_return_filings", "vat_returns", "write_offs", "year_closings", "zm_filings"],
  ...PROTOKOLL_MIT_WERTEN,
]);

/** Ohne alle Rechte: null, wenn der Wert dafür nicht bestimmt ist, bei Rechnungen der Stand als Entwurf */
function fuerSteuerberatung(table: string, value: unknown): unknown {
  // Zeilen eines Bereichs wie Lohn kommen nur mit dem Recht darauf hierher (protokollSichtbar) und dann mit Werten
  if (protokollBereich(table)) return value;
  if (!FUER_STEUERBERATUNG.has(table)) return null;
  if (table === "invoices" && (value as { status?: unknown } | null)?.status === "draft") return null;
  if (table === "seals") return siegelFuerSteuerberatung(value);
  return value;
}

/** Über den Digest ließe sich ein Wert durch Probieren bestätigen: Er bleibt nur, wo auch die Werte der Tabelle stehen */
function siegelFuerSteuerberatung(value: unknown): unknown {
  const siegel = value as { table_name?: string } | null;
  if (!siegel || FUER_STEUERBERATUNG.has(siegel.table_name ?? "")) return value;
  return { ...siegel, digest: null };
}

/** Wert einer Zeile ohne Geheimnisse; `vollstaendig` für den Inhaber, sonst auch ohne, was nur er sehen darf */
export function withoutSecrets(table: string, value: unknown, vollstaendig = false): unknown {
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => !SECRET_KEYS.has(key));
  const hidden = OWNER_ONLY[table];
  if (hidden && !vollstaendig) return Object.fromEntries(entries.filter(([key]) => !hidden.includes(key)));
  // Vom Zertifikat nur die unkritischen Metadaten
  if (table === "elster_certificates") {
    return Object.fromEntries(entries.filter(([key]) => ["id", "filename", "valid_until", "active", "uploaded_at"].includes(key)));
  }
  return Object.fromEntries(entries);
}

/** Einzelne Felder, die nicht jeder sieht, der die Tabelle sehen darf */
function fuerSicht(table: string, value: unknown, sicht: Sicht): unknown {
  const werte = withoutSecrets(table, value) as Record<string, unknown> | null;
  if (!werte || typeof werte !== "object") return werte;
  if (table === "journal_entries") return typeof werte.description === "string" ? { ...werte, description: buchungstext(werte.description, sicht) } : werte;
  // Steuer-ID und Geburtsdatum des Inhabers; Namen, IBAN und Löhne in einer Datei mit Überweisungen
  const versteckt = { company: sicht("inhaber") ? null : "taxpayer", sepa_transfers: sicht("lohn") ? null : "xml" }[table];
  return versteckt ? Object.fromEntries(Object.entries(werte).filter(([key]) => key !== versteckt)) : werte;
}

const yearOfAudit = (year: Abschnitt) => sql`${schema.auditLog.at} >= ${tagesbeginn(yearStart(year))} and ${schema.auditLog.at} < ${berlinEnde(year)}`;

/**
 * In der Reihenfolge der Hash-Kette; Nr. ist die laufende ID, Ketten-Nr. die Position in der Kette. Wer nicht Inhaber ist,
 * bekommt keine Zeilen, die `sicht` nicht zeigt; Werte fehlen, wo sie nicht bestimmt sind, und die Hashes ganz: An ihnen
 * ließe sich ein fehlender Wert durch Probieren bestätigen.
 */
export async function* auditCsv(year: Abschnitt, sicht: Sicht = VOLLE_SICHT, kennungen?: Set<string>): AsyncGenerator<Uint8Array> {
  yield encoder.encode(
    BOM +
      csvLine([
        "Zeitpunkt",
        "Benutzer",
        "Tabelle",
        "Zeilen-ID",
        "Aktion",
        "Alter Wert (JSON)",
        "Neuer Wert (JSON)",
        "Nr.",
        "Ketten-Nr.",
        "Vorgänger-Hash",
        "Hash",
      ]),
  );
  const inhaber = sicht("inhaber");
  const wert = (table: string, value: unknown) => json(fuerSicht(table, inhaber ? value : fuerSteuerberatung(table, value), sicht));
  const hash = (value: Buffer) => (inhaber ? value.toString("hex") : "");
  let after = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(schema.auditLog)
      .where(and(gt(schema.auditLog.seq, after), yearOfAudit(year)))
      .orderBy(asc(schema.auditLog.seq))
      .limit(1000);
    if (rows.length === 0) return;
    const sichtbar = rows.filter((r) => protokollSichtbar(r.tableName, sicht));
    for (const row of sichtbar) if (row.actor) kennungen?.add(row.actor);
    yield encoder.encode(
      sichtbar
        .map((r) =>
          csvLine([
            iso(r.at),
            r.actor,
            r.tableName,
            r.rowId,
            r.action,
            wert(r.tableName, r.oldValue),
            wert(r.tableName, r.newValue),
            r.id,
            r.seq,
            hash(r.prevHash),
            hash(r.rowHash),
          ]),
        )
        .join(""),
    );
    after = rows.at(-1)!.seq;
  }
}

/**
 * Kopf der Kette beim Erstellen und letzter Eintrag des Jahres, zum Aufbewahren außerhalb des Servers. Wer nicht Inhaber
 * ist, bekommt ihn wie die Hashes in audit.csv nicht.
 */
export async function pruefwertText(year: number, now: Date, sicht: Sicht = VOLLE_SICHT): Promise<string> {
  if (!sicht("inhaber")) return "Der Prüfwert des Änderungsprotokolls steht im Jahresarchiv, das der Inhaber lädt.\n";
  const [head, [last]] = await Promise.all([
    chainHead(),
    db
      .select({ seq: schema.auditLog.seq, hash: schema.auditLog.rowHash })
      .from(schema.auditLog)
      .where(yearOfAudit(year))
      .orderBy(desc(schema.auditLog.seq))
      .limit(1),
  ]);
  return [
    `Prüfwert des Änderungsprotokolls`,
    ``,
    `Beim Erstellen dieses Archivs (${now.toISOString()}):`,
    head ? formatPruefwert(head) : "keiner",
    ``,
    `Letzter Eintrag des Jahres ${year}:`,
    last ? formatPruefwert({ seq: last.seq, hash: last.hash.toString("hex") }) : "keiner",
    ``,
    `In Haben unter Einstellungen › Prüfung und Betrieb › Änderungsprotokoll prüfen einfügen und vergleichen.`,
    `Stimmt der Wert, sind Audit-Log und festgeschriebene Daten bis zu diesem Eintrag unverändert.`,
    ``,
  ].join("\n");
}
