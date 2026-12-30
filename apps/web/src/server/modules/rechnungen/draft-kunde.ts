import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { contactRoleProblem } from "../stammdaten/index.ts";
import { gehoertZumKunden } from "./correction-checks.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Invoice } from "./invoices.ts";
import { customerChangeProblem } from "./leistungen-kunde.ts";

/* Welcher Kunde an einen Rechnungsentwurf passt */

/** Rechnungen gehen an Kunden; ein Lieferant oder ein unbekannter Kontakt passt nicht */
export async function assertCustomer(tx: Tx, contactId: string | null | undefined) {
  if (!contactId) return;
  const problem = await contactRoleProblem(tx, contactId, "kunde");
  if (problem) throw new InvoiceError(problem);
}

/** Neuer Kunde an einem Entwurf; eine Korrektur bleibt beim Kunden ihrer Rechnung, auch wenn er kein Kunde mehr ist */
export async function pruefeKundenwechsel(tx: Tx, draft: Invoice, contactId: string | null | undefined) {
  const entriesProblem = await customerChangeProblem(tx, draft.id, contactId ?? null);
  if (entriesProblem) throw new InvoiceError(entriesProblem);
  if (!draft.correctsId) return assertCustomer(tx, contactId);
  const { id, contactId: kunde } = schema.invoices;
  const [original] = await tx.select({ id, contactId: kunde }).from(schema.invoices).where(eq(id, draft.correctsId));
  if (original && !(await gehoertZumKunden(original, { id: draft.id, contactId: contactId ?? null }, tx))) {
    throw new InvoiceError(
      "Eine Korrektur bleibt beim Kunden der ursprünglichen Rechnung. Ging die Rechnung an den falschen Kunden, storniere sie und stelle dem richtigen eine neue aus.",
      { felder: ["contactId"] },
    );
  }
}
