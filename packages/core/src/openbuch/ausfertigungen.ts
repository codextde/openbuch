import { words } from "../matching-text.ts";
import { gleicheForm, type Nummernform, nummernform } from "./rechnungsnummer.ts";
import type { BelegZurZahlung } from "./zahlung-zum-beleg.ts";

/*
 * Dieselbe Rechnung als mehrere Belege, etwa aus der E-Mail und als Foto. Bei Tausenden Belegen über denselben Betrag wären es
 * Millionen Vergleiche, deshalb steht jeder nur neben denen, die überhaupt passen können.
 */

const summen = (b: BelegZurZahlung) => [...b.betraege, ...b.ueberweisungen.map((u) => u.betrag), ...(b.bezahlt ?? []).map((z) => z.betrag)];

const mitNummern = new WeakMap<BelegZurZahlung, { formen: readonly Nummernform[]; name: ReadonlySet<string> }>();
function zerlegt(b: BelegZurZahlung) {
  const da = mitNummern.get(b) ?? { formen: b.nummern.map(nummernform), name: words(b.name) };
  mitNummern.set(b, da);
  return da;
}

/** Zwei Ausfertigungen einer Rechnung: gleiche Nummer, ohne Nummer gleicher Tag, je mit demselben Betrag bei demselben Empfänger */
export function gleicheRechnung(a: BelegZurZahlung, b: BelegZurZahlung): boolean {
  if (!summen(a).some((s) => summen(b).includes(s))) return false;
  const [eine, andere] = [zerlegt(a), zerlegt(b)];
  if (!a.ibans.some((i) => b.ibans.includes(i)) && ![...eine.name].some((w) => andere.name.has(w))) return false;
  if (a.nummern.length > 0 && b.nummern.length > 0) return eine.formen.some((x) => andere.formen.some((y) => gleicheForm(x, y)));
  return a.datum !== null && a.datum === b.datum;
}

export const paarSchluessel = (a: string, b: string) => [a, b].sort().join("|");

/** Womit gleicheRechnung einen Beleg überhaupt finden kann: das letzte Zeichen seiner Nummern, ohne Nummer auf einer Seite der Tag */
function merkmale(b: BelegZurZahlung) {
  const enden = zerlegt(b).formen.map((form) => `n${form.verbunden.at(-1) ?? ""}`);
  return enden.length > 0
    ? { eigene: [...enden, `t${b.datum}`], gesuchte: [...enden, `o${b.datum}`] }
    : { eigene: [`t${b.datum}`, `o${b.datum}`], gesuchte: [`t${b.datum}`] };
}

/** Ausfertigungen einer Rechnung zusammen; verglichen wird nur, was denselben Betrag und ein gleiches Merkmal hat */
export function ausfertigungen(belege: readonly BelegZurZahlung[], verschiedene: ReadonlySet<string>): BelegZurZahlung[][] {
  const gruppen: BelegZurZahlung[][] = [];
  const jeMerkmal = new Map<string, Set<number>>();
  const passt = (gruppe: readonly BelegZurZahlung[], b: BelegZurZahlung) =>
    gruppe.some((x) => gleicheRechnung(x, b)) && gruppe.every((x) => !verschiedene.has(paarSchluessel(x.id, b.id)));
  for (const b of belege) {
    const { eigene, gesuchte } = merkmale(b);
    const jeSumme = (liste: readonly string[]) => summen(b).flatMap((s) => liste.map((merkmal) => `${s}${merkmal}`));
    const infrage = [...new Set(jeSumme(gesuchte).flatMap((m) => [...(jeMerkmal.get(m) ?? [])]))].sort((x, y) => x - y);
    const nr = infrage.find((n) => passt(gruppen[n]!, b)) ?? gruppen.push([]) - 1;
    gruppen[nr]!.push(b);
    for (const m of jeSumme(eigene)) jeMerkmal.set(m, (jeMerkmal.get(m) ?? new Set()).add(nr));
  }
  return gruppen;
}
