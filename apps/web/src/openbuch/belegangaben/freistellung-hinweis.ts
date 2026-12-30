import { formatDate } from "../../lib/format.ts";
import type { Belegvorgaben } from "./vorgaben.ts";

/** Was zur gewählten Bescheinigung zu sagen ist: Gelten muss sie, wenn der Kunde zahlt (§ 48 Abs. 2 Satz 1 EStG), nicht nur am Rechnungstag */
export function freistellungHinweis(
  alle: Belegvorgaben["freistellungen"],
  issueDate: string,
  dueDate: string | null,
): { art: "fehlt" | "warnung" | "ok"; text: string } {
  const am = (tag: string) => alle.filter((f) => f.validFrom <= tag && tag <= f.validTo).sort((a, b) => b.validTo.localeCompare(a.validTo))[0];
  const [heute, zahlung] = [am(issueDate), am(dueDate ?? issueDate)];
  const ohneAbzug = "Dein Kunde zahlt dann ohne 15 % Steuerabzug";
  if (issueDate !== "" && !heute && !zahlung)
    return { art: "fehlt", text: `Am ${formatDate(issueDate)} gilt keine. Hinterleg eine neue unter Einstellungen › Rechnungen.` };
  if (heute && dueDate && !zahlung)
    return {
      art: "warnung",
      text: `Sie gilt nur bis ${formatDate(heute.validTo)}, fällig ist die Rechnung am ${formatDate(dueDate)}. Zahlt dein Kunde erst nach dem Ablauf, behält er 15 % ein. Hinterleg vorher die neue unter Einstellungen › Rechnungen.`,
    };
  return { art: "ok", text: `${ohneAbzug}${zahlung ? `; sie gilt bis ${formatDate(zahlung.validTo)}` : ""}.` };
}
