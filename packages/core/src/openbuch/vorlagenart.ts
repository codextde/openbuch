import type { MailTemplateKind } from "../mail-templates.ts";

/** Art der Vorlage für eine Rechnung */
export function invoiceTemplateKind(invoice: { kind: "rechnung" | "storno" | "korrektur"; variant?: "abschlag" | "schluss" | null }): MailTemplateKind {
  if (invoice.kind !== "rechnung") return invoice.kind;
  return invoice.variant ?? "rechnung";
}
