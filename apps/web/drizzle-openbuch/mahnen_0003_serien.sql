-- E-Mail einer wiederkehrenden Rechnung: benannte Vorlage oder eigener Text (serien-mail-schema.ts), null = Standardvorlage
ALTER TABLE recurring_invoices ADD COLUMN openbuch_mail jsonb CHECK (jsonb_typeof(openbuch_mail) = 'object');
