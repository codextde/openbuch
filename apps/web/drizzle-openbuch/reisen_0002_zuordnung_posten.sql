-- Bankumsatz auf einen sonstigen Posten (openbuch_posten): Kaution, Darlehen, durchlaufender Posten, Reisekosten eines Mitarbeiters
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'posten';
