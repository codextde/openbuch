import { addDays, formatEuro } from "@haben/core";
import { einbehalteBis, listInvoices } from "../rechnungen/index.ts";
import type { Frist } from "./fristen.ts";

/** Ausgezahlte Einbehalte bleiben wie andere erledigte Fristen noch 60 Tage stehen */
const NACHLAUF = 60;

/** Sicherheitseinbehalte, die fällig werden; offen, solange an der Rechnung etwas fehlt */
export async function einbehaltFristen(today: string, bis: string): Promise<Frist[]> {
  const einbehalte = await einbehalteBis(bis);
  if (einbehalte.length === 0) return [];
  const offen = new Map((await listInvoices(today)).map((i) => [i.id, i.open]));
  return einbehalte.flatMap(({ id, number, customer, amount, dueDate }): Frist[] => {
    const fehlt = Math.min(amount, offen.get(id) ?? 0);
    if (fehlt <= 0 && dueDate < addDays(today, -NACHLAUF)) return [];
    return [
      {
        id: `einbehalt-${id}-${dueDate}`,
        art: "einbehalt",
        datum: dueDate,
        titel: `Sicherheitseinbehalt aus Rechnung ${number}`,
        detail: `${customer}, ${formatEuro(fehlt > 0 ? fehlt : amount)}. Vor dem Tag Mängel klären und den Betrag anfordern.`,
        status: fehlt > 0 ? "offen" : "erledigt",
        link: `/rechnungen/${id}`,
      },
    ];
  });
}
