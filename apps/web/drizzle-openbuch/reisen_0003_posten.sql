-- Sonstige Forderungen und Verbindlichkeiten (docs/sonstige-posten.md): was außerhalb von Rechnungen und Belegen offen ist. Was darauf
-- eingeht oder abgeht, steht in den Bewegungen; offen ist ihre Summe (positiv: der Betrieb schuldet, negativ: er bekommt).
CREATE TABLE openbuch_posten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('reisekosten', 'kautionErhalten', 'kautionGezahlt', 'durchlaufend', 'darlehenGegeben', 'gesellschafterdarlehen',
    'gesellschafterforderung', 'anzahlung')),
  bezeichnung text NOT NULL CHECK (char_length(btrim(bezeichnung)) BETWEEN 1 AND 200),
  partner text NOT NULL DEFAULT '' CHECK (char_length(partner) <= 200),
  contact_id uuid REFERENCES contacts (id) ON DELETE SET NULL,
  beginn date NOT NULL,
  ende date CHECK (ende >= beginn),
  -- Vereinbarter Betrag, wenn er feststeht
  betrag bigint CHECK (betrag > 0),
  -- Nur bei Darlehen: Restlaufzeit, die das Konto bestimmt, und Zinssatz im Jahr in Basispunkten
  laufzeit text NOT NULL DEFAULT 'ohne' CHECK (laufzeit IN ('ohne', 'bis1', 'bis5', 'ueber5')),
  zinssatz integer CHECK (zinssatz BETWEEN 0 AND 10000),
  notiz text NOT NULL DEFAULT '' CHECK (char_length(notiz) <= 2000),
  reise_id uuid UNIQUE REFERENCES openbuch_reisen (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_posten_reise CHECK ((art = 'reisekosten') = (reise_id IS NOT NULL))
);
CREATE INDEX openbuch_posten_art ON openbuch_posten (art, beginn);

-- Ein später Beleg kann auch über einen Posten bezahlt sein: vom Mitarbeiter auf einer Reise ausgelegt, vom Darlehensgeber direkt überwiesen
ALTER TABLE openbuch_belegzahlungen DROP CONSTRAINT openbuch_belegzahlungen_weg_check;
ALTER TABLE openbuch_belegzahlungen ADD CONSTRAINT openbuch_belegzahlungen_weg_check CHECK (weg IN ('kasse', 'privat', 'posten', 'darlehen'));

-- Nur anhängen. Eine Bewegung zeigt auf das, was sie gebucht hat; den Betrag trägt dessen Zeile. Wird die Zuordnung, die Kassenzeile oder die
-- Belegzahlung aufgehoben, zählt ihre Gegenzeile von selbst mit. Tag und Betrag stehen nur hier bei einer eigenen Buchung, bei der Kaution
-- einer Ausgangsrechnung und ohne jeden Verweis bei dem, was schon vor OpenBuch offen war.
CREATE TABLE openbuch_posten_bewegungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  posten_id uuid NOT NULL REFERENCES openbuch_posten (id),
  teil text NOT NULL DEFAULT 'kapital' CHECK (teil IN ('kapital', 'zins')),
  allocation_id uuid UNIQUE REFERENCES allocations (id),
  cash_entry_id uuid UNIQUE REFERENCES cash_entries (id),
  belegzahlung_id uuid UNIQUE REFERENCES openbuch_belegzahlungen (id),
  journal_entry_id uuid UNIQUE REFERENCES journal_entries (id),
  invoice_id uuid UNIQUE REFERENCES invoices (id),
  datum date,
  betrag bigint CHECK (betrag <> 0),
  text text NOT NULL DEFAULT '',
  reverses_id uuid UNIQUE REFERENCES openbuch_posten_bewegungen (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_posten_bewegungen_quelle CHECK (num_nonnulls(allocation_id, cash_entry_id, belegzahlung_id, journal_entry_id, invoice_id) <= 1),
  CONSTRAINT openbuch_posten_bewegungen_betrag CHECK (
    num_nonnulls(datum, betrag) = CASE WHEN num_nonnulls(allocation_id, cash_entry_id, belegzahlung_id) = 0 THEN 2 ELSE 0 END
  ),
  CONSTRAINT openbuch_posten_bewegungen_storno CHECK (reverses_id IS NULL OR num_nonnulls(allocation_id, cash_entry_id, belegzahlung_id, invoice_id) = 0)
);
CREATE INDEX openbuch_posten_bewegungen_posten ON openbuch_posten_bewegungen (posten_id);

-- Zahlungen, mit denen eine gebuchte Reise ihre ausgelegten Belege bezahlt hat; ihr Storno hebt genau diese wieder auf
CREATE TABLE openbuch_reise_auslagen (
  belegzahlung_id uuid PRIMARY KEY REFERENCES openbuch_belegzahlungen (id),
  reise_id uuid NOT NULL REFERENCES openbuch_reisen (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_reise_auslagen_reise ON openbuch_reise_auslagen (reise_id);
CREATE TRIGGER openbuch_reise_auslagen_append_only BEFORE UPDATE OR DELETE ON openbuch_reise_auslagen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_reise_auslagen_audit AFTER INSERT ON openbuch_reise_auslagen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_reise_auslagen_no_truncate BEFORE TRUNCATE ON openbuch_reise_auslagen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Überweisungen, die zu einer Reise vorbereitet sind
CREATE TABLE openbuch_reise_ueberweisungen (
  ueberweisung_id uuid PRIMARY KEY REFERENCES openbuch_ueberweisungen (id) ON DELETE CASCADE,
  reise_id uuid NOT NULL REFERENCES openbuch_reisen (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_reise_ueberweisungen_reise ON openbuch_reise_ueberweisungen (reise_id);
CREATE TRIGGER openbuch_reise_ueberweisungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_reise_ueberweisungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_reise_ueberweisungen_no_truncate BEFORE TRUNCATE ON openbuch_reise_ueberweisungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Art und Laufzeit bestimmen das Konto: Sie stehen fest, sobald etwas gebucht ist
CREATE FUNCTION haben_openbuch_posten_konto() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM openbuch_posten_bewegungen WHERE posten_id = OLD.id) THEN
    IF TG_OP = 'DELETE' OR NEW.art <> OLD.art OR NEW.laufzeit <> OLD.laufzeit OR NEW.reise_id IS DISTINCT FROM OLD.reise_id THEN
      RAISE EXCEPTION 'Posten % ist bebucht: Art und Laufzeit stehen fest', OLD.id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER openbuch_posten_konto BEFORE UPDATE OR DELETE ON openbuch_posten
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_posten_konto();
CREATE TRIGGER openbuch_posten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_posten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_posten_no_truncate BEFORE TRUNCATE ON openbuch_posten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TRIGGER openbuch_posten_bewegungen_append_only BEFORE UPDATE OR DELETE ON openbuch_posten_bewegungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_posten_bewegungen_audit AFTER INSERT ON openbuch_posten_bewegungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_posten_bewegungen_no_truncate BEFORE TRUNCATE ON openbuch_posten_bewegungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
