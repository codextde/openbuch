/* Namen der Tabellen und Felder im Änderungsprotokoll, für Anzeige und CSV. Was hier fehlt, erscheint mit seinem technischen Namen */

export const PROTOKOLL_BEREICHE = {
  verkauf: {
    label: "Angebote und Rechnungen",
    tabellen: {
      invoices: "Rechnung",
      invoice_lines: "Rechnungsposition",
      invoice_taxes: "Steuer der Rechnung",
      invoice_attachments: "Anhang der Rechnung",
      invoice_settlements: "Verrechnung einer Rechnung",
      quotes: "Angebot",
      quote_lines: "Angebotsposition",
      order_confirmations: "Auftragsbestätigung",
      delivery_notes: "Lieferschein",
      openbuch_exemption_certificates: "Freistellungsbescheinigung",
      openbuch_document_archive: "Archivierter Beleg",
      openbuch_retention_releases: "Sicherheitseinbehalt fällig gestellt",
      delivery_note_drafts: "Lieferschein-Entwurf",
      delivery_note_cancellations: "Storno eines Lieferscheins",
      dunnings: "Mahnung",
      dunning_holds: "Mahnstopp",
      installment_plans: "Ratenzahlung",
      recurring_invoices: "Wiederkehrende Rechnung",
      service_entries: "Zeiteintrag",
      scheduled_mails: "Geplanter Versand",
      self_billings: "Gutschrift an Lieferanten",
      write_offs: "Ausbuchung",
    },
  },
  belege: {
    label: "Belege",
    tabellen: {
      documents: "Beleg",
      document_splits: "Position des Belegs",
      document_amounts: "Betrag des Belegs",
      document_cancellations: "Storno eines Belegs",
      document_settlements: "Verrechnung eines Belegs",
      document_hospitality: "Bewirtung",
      document_recharges: "Weiterberechnung",
      document_iban_decisions: "IBAN des Belegs",
      recurring_documents: "Dauerbeleg",
      inbox_messages: "Beleg per E-Mail",
      inbox_dismissals: "Abgehakter Hinweis zu einer E-Mail",
    },
  },
  bank: {
    label: "Bank und Kasse",
    tabellen: {
      allocations: "Zuordnung",
      allocation_notes: "Notiz zur Zuordnung",
      bank_transactions: "Bankumsatz",
      bank_imports: "Kontoauszug",
      bank_statements: "Kontoauszug (PDF)",
      bank_accounts: "Bankkonto",
      bank_connections: "Bankverbindung",
      fints_connections: "Bankverbindung (FinTS)",
      vivid_connections: "Bankverbindung (Vivid)",
      bank_manual_entries: "Umsatz von Hand",
      bank_neutralizations: "Verrechnung zweier Umsätze",
      bank_private_marks: "Privat markiert",
      cash_entries: "Kassenbuchung",
      cash_counts: "Kassensturz",
      sepa_transfers: "Überweisung",
      sepa_transfer_items: "Position der Überweisung",
      sepa_direct_debits: "Lastschrift",
      sepa_mandates: "SEPA-Mandat",
    },
  },
  buchhaltung: {
    label: "Buchhaltung",
    tabellen: {
      journal_entries: "Buchung",
      own_accounts: "Eigenes Konto",
      cost_centers: "Kostenstelle",
      openbuch_stornogruende: "Grund eines Stornos",
      openbuch_posten: "Sonstiger Posten",
      openbuch_posten_bewegungen: "Bewegung eines sonstigen Postens",
      openbuch_posten_dateien: "Unterlage am sonstigen Posten",
      openbuch_darlehen_auszahlungen: "Darlehen direkt an Lieferanten ausgezahlt",
      pauschalen: "Pauschale",
      trips: "Fahrt",
      openbuch_arbeitswege: "Wege zur Betriebsstätte",
      openbuch_arbeitsweg_jahre: "Gebuchte Wege zur Betriebsstätte",
      loans: "Darlehen",
      assets: "Anlage",
      asset_additions: "Zugang einer Anlage",
      asset_depreciations: "Abschreibung",
      vehicles: "Fahrzeug",
      year_closings: "Jahresabschluss",
      datev_exports: "DATEV-Export",
      business_plans: "Plan",
      liquidity_plan_items: "Planposten",
    },
  },
  steuern: {
    label: "Steuern",
    tabellen: {
      vat_returns: "Voranmeldung",
      vat_return_submissions: "Übermittlung einer Voranmeldung",
      vat_return_filings: "Abgabevermerk einer Voranmeldung",
      vat_frequencies: "Voranmeldungszeitraum",
      vat_extensions: "Dauerfristverlängerung",
      zm_submissions: "Zusammenfassende Meldung",
      annual_submissions: "Jahreserklärung",
      elster_messages: "Nachricht an das Finanzamt",
      elster_certificates: "ELSTER-Zertifikat",
      kleinunternehmer_changes: "Kleinunternehmer",
    },
  },
  lohn: {
    label: "Lohn",
    tabellen: {
      employees: "Mitarbeiter",
      payslips: "Lohnabrechnung",
      payslip_cancellations: "Storno einer Lohnabrechnung",
      payroll_runs: "Lohnlauf",
      lsta_submissions: "Lohnsteuer-Anmeldung",
      lstb_submissions: "Lohnsteuerbescheinigung",
      sv_portal_filings: "SV-Meldung",
      openbuch_lohn_grundlagen: "Grundlage einer Lohnabrechnung",
      openbuch_lohn_korrekturen: "Lohnkorrektur",
      openbuch_abwesenheiten: "Abwesenheit",
      openbuch_erstattungsantraege: "Erstattungsantrag (U1, U2)",
      openbuch_uv_tarifstellen: "Gefahrtarifstelle",
      openbuch_uv_zuordnungen: "Zuordnung zur Gefahrtarifstelle",
      openbuch_lohn_ausland: "Bescheinigung zum Ausland",
      openbuch_kurzarbeit: "Kurzarbeit",
      openbuch_kurzarbeit_monate: "Ausfallstunden bei Kurzarbeit",
      openbuch_kurzarbeit_antraege: "Antrag auf Kurzarbeitergeld",
      openbuch_lohn_ende: "Ende des Lohns",
      openbuch_uv_stunden: "Arbeitsstunden für die Unfallversicherung",
      openbuch_urlaub_buchungen: "Urlaubskonto",
      openbuch_krankmeldungen: "Krankmeldung",
      openbuch_personalakte: "Dokument der Personalakte",
      openbuch_personalakte_vermerke: "Vermerk in der Personalakte",
      openbuch_personalakte_zugriffe: "Zugriff auf die Personalakte",
      openbuch_elstam: "Steuermerkmale (ELStAM)",
      openbuch_jahresausgleich: "Lohnsteuer-Jahresausgleich",
      openbuch_reisen: "Reisekosten",
      openbuch_reise_belege: "Beleg einer Reise",
      openbuch_reise_stornos: "Storno von Reisekosten",
      openbuch_reise_auslagen: "Ausgelegter Beleg einer Reise",
      openbuch_reise_ueberweisungen: "Überweisung zu einer Reise",
    },
  },
  kontakte: {
    label: "Kontakte und Artikel",
    tabellen: {
      contacts: "Kontakt",
      contact_persons: "Ansprechpartner",
      contact_notes: "Notiz am Kontakt",
      contact_files: "Datei am Kontakt",
      contact_tags: "Tag am Kontakt",
      articles: "Artikel",
      article_discounts: "Rabatt",
      tags: "Tag",
      text_blocks: "Textbaustein",
      units: "Einheit",
    },
  },
  einstellungen: {
    label: "Einstellungen",
    tabellen: {
      company: "Firma",
      bankverbindungen: "Bankverbindung auf Rechnungen",
      mail_settings: "E-Mail-Versand",
      letterhead_profiles: "Markenprofil",
      beleg_layouts: "Beleggestaltung",
      webhooks: "Webhook",
      archive_target: "Ablage",
      custom_pages: "Eigene Seite",
      openbuch_kanzlei: "Meine Steuerberatung",
      openbuch_sicherheit: "Sicherheit",
    },
  },
  zugaenge: {
    label: "Zugänge",
    tabellen: {
      user: "Zugang",
      openbuch_rechte: "Recht",
      openbuch_einladungen: "Recht einer Einladung",
      invitations: "Einladung",
      user_logins: "Anmeldung",
      password_changes: "Passwortwechsel",
      password_reset_links: "Link für ein neues Passwort",
      openbuch_konto_links: "Link per E-Mail",
      openbuch_zweitadressen: "Zweite E-Mail-Adresse",
      openbuch_vertraute_browser: "Browser ohne zweiten Schritt",
      openbuch_app_sperren: "App-Sperre",
      openbuch_postfach: "Adresse für Rechnungen",
      two_factor: "Authenticator-App",
      passkey: "Passkey",
      token_events: "API-Token",
      sso_roles: "Rolle aus dem SSO",
      openbuch_rueckfragen: "Rückfrage",
      openbuch_rueckfrage_nachrichten: "Nachricht zur Rückfrage",
      openbuch_austausch_dateien: "Datei im Austausch",
      mail_log: "E-Mail",
    },
  },
} as const satisfies Record<string, { label: string; tabellen: Record<string, string> }>;

export type ProtokollBereich = keyof typeof PROTOKOLL_BEREICHE;
export const PROTOKOLL_BEREICH_LISTE = Object.keys(PROTOKOLL_BEREICHE) as ProtokollBereich[];

const TABELLEN: Readonly<Record<string, string>> = Object.assign({}, ...Object.values(PROTOKOLL_BEREICHE).map(({ tabellen }) => tabellen));

export const tabellenName = (tabelle: string): string => TABELLEN[tabelle] ?? tabelle;
export const benannteTabellen = (bereich?: ProtokollBereich): string[] => Object.keys(bereich ? PROTOKOLL_BEREICHE[bereich].tabellen : TABELLEN);

const FELDER: Readonly<Record<string, string>> = {
  number: "Nummer",
  name: "Name",
  label: "Bezeichnung",
  description: "Beschreibung",
  status: "Status",
  kind: "Art",
  role: "Rolle",
  email: "E-Mail",
  amount: "Betrag",
  net: "Netto",
  gross: "Brutto",
  tax: "Steuer",
  tax_rate: "Steuersatz",
  unit_price: "Einzelpreis",
  quantity: "Menge",
  unit: "Einheit",
  date: "Datum",
  issue_date: "Rechnungsdatum",
  due_date: "Fällig am",
  document_date: "Belegdatum",
  booking_date: "Buchungstag",
  service_from: "Leistung von",
  service_to: "Leistung bis",
  paid_at: "Bezahlt am",
  locked_at: "Festgeschrieben",
  created_at: "Angelegt",
  created_by: "Angelegt von",
  updated_at: "Geändert",
  uploaded_at: "Hochgeladen",
  archived_at: "Archiviert",
  supplier_name: "Lieferant",
  invoice_number: "Rechnungsnummer",
  invoice_id: "Rechnung",
  document_id: "Beleg",
  contact_id: "Kontakt",
  transaction_id: "Umsatz",
  reverses_id: "Hebt auf",
  filename: "Datei",
  category: "Kategorie",
  payment_method: "Bezahlung",
  note: "Notiz",
  reason: "Grund",
  grund: "Grund",
  text: "Text",
  iban: "IBAN",
  bic: "BIC",
  counterparty_name: "Gegenpartei",
  counterparty_iban: "IBAN der Gegenpartei",
  purpose: "Zweck",
  kundennummer: "Kundennummer",
  strasse: "Straße",
  plz: "PLZ",
  ort: "Ort",
  land: "Land",
  steuernummer: "Steuernummer",
  ust_id: "USt-IdNr.",
  kontenrahmen: "Kontenrahmen",
  versteuerung: "Versteuerung",
  rechtsform: "Rechtsform",
  bereich: "Bereich",
  stufe: "Stufe",
  user_id: "Zugang",
  method: "Art der Anmeldung",
  source_type: "Herkunft",
  two_factor_enabled: "Zweiter Faktor",
  password_login_disabled_at: "Nur mit Passkey seit",
  recipient: "Empfänger",
  subject: "Betreff",
  ip_speichern: "IP-Adressen speichern",
  version: "Fassung",
  from_month: "Ab Monat",
  dienstwagen: "Dienstwagen",
  accepted_at: "Eingelöst",
  accepted_email: "Eingelöst mit",
  expires_at: "Gültig bis",
  revoked_at: "Zurückgezogen",
  rechte: "Rechte",
  versandt_at: "Verschickt",
  art: "Art",
  geraet: "Gerät",
  erstellt_at: "Angelegt",
  ablauf_at: "Gültig bis",
  eingeloest_at: "Eingelöst",
  bestaetigt_at: "Bestätigt",
  hochgeladen_at: "Hochgeladen",
  geoeffnet_at: "Geöffnet",
  ordner: "Ordner",
  notiz: "Notiz",
  seite: "Seite",
  size: "Größe in Byte",
  passwort_online: "Passwörter online prüfen",
};

export const feldName = (feld: string): string => FELDER[feld] ?? feld.replaceAll("_", " ");

export const AKTIONEN = { INSERT: "angelegt", UPDATE: "geändert", DELETE: "gelöscht" } as const;
export type Aktion = keyof typeof AKTIONEN;

type Werte = Readonly<Record<string, unknown>>;

/** Felder, die in jeder Zeile stehen und nichts sagen */
const UNWICHTIG = new Set(["id", "updated_at", "token_hash", "credential_id", "public_key", "counter", "aaguid"]);
/** Centbeträge in den Tabellen */
const CENT = /^(amount|net|gross|tax|unit_price|paid_amount|price|total|balance)$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const ZEITPUNKT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const TEXT_MAX = 300;

const datum = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
const zeitpunkt = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "medium" });
const euro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

/** Wert, wie ihn die Seite zeigt; leer heißt, dass keiner da ist */
export function wertText(feld: string, wert: unknown): string {
  if (wert === null || wert === undefined || wert === "") return "";
  if (typeof wert === "boolean") return wert ? "ja" : "nein";
  if (typeof wert === "number") return CENT.test(feld) ? euro.format(wert / 100) : String(wert);
  if (typeof wert === "string") {
    if (DATUM.test(wert)) return datum.format(new Date(`${wert}T12:00:00Z`));
    if (ZEITPUNKT.test(wert)) return zeitpunkt.format(new Date(wert));
    return wert.length > TEXT_MAX ? `${wert.slice(0, TEXT_MAX)} …` : wert;
  }
  const json = JSON.stringify(wert);
  return json.length > TEXT_MAX ? `${json.slice(0, TEXT_MAX)} …` : json;
}

export interface Feldaenderung {
  feld: string;
  alt: string;
  neu: string;
}

/** Was sich geändert hat: bei „geändert“ nur die Felder mit anderem Wert, sonst alle, in denen etwas steht */
export function feldaenderungen(alt: Werte | null, neu: Werte | null): Feldaenderung[] {
  const felder = [...new Set([...Object.keys(alt ?? {}), ...Object.keys(neu ?? {})])].filter((feld) => !UNWICHTIG.has(feld));
  return felder.flatMap((feld) => {
    if (alt && neu && JSON.stringify(alt[feld] ?? null) === JSON.stringify(neu[feld] ?? null)) return [];
    const zeile = { feld: feldName(feld), alt: wertText(feld, alt?.[feld]), neu: wertText(feld, neu?.[feld]) };
    return zeile.alt || zeile.neu ? [zeile] : [];
  });
}

const BEZEICHNUNGEN = [
  "number",
  "supplier_name",
  "label",
  "filename",
  "name",
  "description",
  "counterparty_name",
  "subject",
  "email",
  "grund",
  "text",
  "bereich",
];

/** Woran man den Datensatz erkennt, etwa Nummer oder Name */
export function bezeichnung(werte: Werte | null): string {
  for (const feld of BEZEICHNUNGEN) {
    const wert = werte?.[feld];
    if (typeof wert === "string" && wert.trim()) return wert.length > 80 ? `${wert.slice(0, 80)} …` : wert;
  }
  return "";
}

export type ProtokollZiel =
  | { to: "/rechnungen/$id" | "/belege/$id" | "/angebote/$id" | "/kontakte/$id"; params: { id: string } }
  | { to: "/bank"; search: { konto: "alle"; filter: "alle"; umsatz: string } };

const EIGENE_SEITE = { invoices: "/rechnungen/$id", documents: "/belege/$id", quotes: "/angebote/$id", contacts: "/kontakte/$id" } as const;
const VERWEISE = [
  ["invoice_id", "/rechnungen/$id"],
  ["document_id", "/belege/$id"],
  ["quote_id", "/angebote/$id"],
  ["contact_id", "/kontakte/$id"],
] as const;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = (wert: unknown): string | null => (typeof wert === "string" && UUID.test(wert) ? wert : null);

/** Seite zum Datensatz, soweit es eine gibt; Positionen führen zu ihrem Beleg. Gelöschtes hat keine */
export function protokollZiel(tabelle: string, zeile: string | null, aktion: Aktion, werte: Werte | null): ProtokollZiel | null {
  const eigene = Object.hasOwn(EIGENE_SEITE, tabelle) ? EIGENE_SEITE[tabelle as keyof typeof EIGENE_SEITE] : null;
  const id = uuid(zeile);
  if (eigene) return id && aktion !== "DELETE" ? { to: eigene, params: { id } } : null;
  const umsatz = tabelle === "bank_transactions" ? id : uuid(werte?.transaction_id);
  if (umsatz) return { to: "/bank", search: { konto: "alle", filter: "alle", umsatz } };
  for (const [feld, to] of VERWEISE) {
    const ziel = uuid(werte?.[feld]);
    if (ziel) return { to, params: { id: ziel } };
  }
  return null;
}
