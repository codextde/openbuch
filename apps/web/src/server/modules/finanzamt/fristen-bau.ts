import { addDays, formatEuro } from "@haben/core";
import { einbehalteBis, listInvoices } from "../rechnungen/index.ts";
import { ablaufendeFreistellungen } from "../stammdaten/index.ts";
import type { Frist } from "./fristen.ts";

/** Ausgezahlte Einbehalte bleiben wie andere erledigte Fristen noch 60 Tage stehen */
const NACHLAUF = 60;

/** Sicherheitseinbehalte, die fällig werden; offen, solange an der Rechnung etwas fehlt */
export async function einbehaltFristen(today: string, bis: string): Promise<Frist[]> {
  const einbehalte = await einbehalteBis(bis);
  if (einbehalte.length === 0) return [];
  const rechnungen = new Map((await listInvoices(today)).map((i) => [i.id, i]));
  return einbehalte.flatMap(({ id, number, customer, amount, dueDate }): Frist[] => {
    const { open = 0, listStatus } = rechnungen.get(id) ?? {};
    // Ein ausgebuchter Einbehalt kommt nicht mehr
    if (listStatus === "ausgebucht") return [];
    const fehlt = Math.min(amount, open);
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

/** Ablauf der Freistellungsbescheinigung, wenn sich keine neue anschließt; danach behalten Kunden 15 % ein (§ 48 Abs. 1 EStG) */
export async function freistellungFristen(today: string, bis: string): Promise<Frist[]> {
  return (await ablaufendeFreistellungen(bis))
    .filter(({ validTo }) => validTo >= addDays(today, -NACHLAUF))
    .map(({ id, number, taxOffice, validTo }) => ({
      id: `freistellung-${id}`,
      art: "freistellung",
      datum: validTo,
      titel: "Freistellungsbescheinigung läuft ab",
      detail: `Nummer ${number}, ${taxOffice}. Beantrage die neue einige Wochen vorher, sonst behalten Kunden 15 % ein.`,
      status: "offen",
      link: "/einstellungen?bereich=rechnungen",
    }));
}
