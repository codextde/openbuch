import { mitSummen } from "../sozialversicherung/typen.ts";
import { einzugsstelle } from "./beitragsnachweis.ts";
import type { SvAbrechnung, SvPerson } from "./typen.ts";

/**
 * Eine Einmalzahlung von Januar bis März, die nach § 23a Abs. 4 SGB IV zum Vorjahr gehört, ist mit den Merkmalen vom Dezember
 * zu verbeitragen. Hat die Person seitdem die Kasse gewechselt, gehen diese Beiträge an die Kasse vom Dezember (§ 28i SGB IV)
 * und die laufenden an die neue. `dezember`: die Person im Dezember des Vorjahres.
 */
export function maerzklauselTeile<T extends SvAbrechnung>(a: T, dezember: SvPerson): T[] {
  const { einmalig, ...sv } = a.sv;
  const damals = einzugsstelle(dezember);
  if (!einmalig?.vorjahr || !einmalig.anteile || !damals || damals.betriebsnummer === einzugsstelle(a.person)?.betriebsnummer) return [a];
  const { insolvenzgeld, ...teil } = einmalig.anteile;
  const ohne = (zweig: keyof typeof teil) => ({ an: sv[zweig].an - teil[zweig].an, ag: sv[zweig].ag - teil[zweig].ag });
  const laufend = mitSummen({
    ...sv,
    bemessung: { ...sv.bemessung, kvPv: sv.bemessung.kvPv - einmalig.kvPv, rvAv: sv.bemessung.rvAv - einmalig.rvAv },
    ...{ kv: ohne("kv"), kvZusatz: ohne("kvZusatz"), pv: ohne("pv"), rv: ohne("rv"), av: ohne("av") },
    umlagen: { ...sv.umlagen, insolvenzgeld: sv.umlagen.insolvenzgeld - insolvenzgeld },
  });
  const vorjahr = mitSummen({
    personengruppe: sv.personengruppe,
    bemessung: { kvPv: einmalig.kvPv, rvAv: einmalig.rvAv, arbeitnehmer: null },
    ...teil,
    umlagen: { u1: 0, u2: 0, insolvenzgeld },
    pauschsteuer: 0,
    einmalig,
  });
  return [
    { ...a, sv: laufend },
    { ...a, person: dezember, sv: vorjahr },
  ];
}
