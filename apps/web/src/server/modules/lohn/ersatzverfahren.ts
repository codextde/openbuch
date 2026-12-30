import type { PayslipMitarbeiter } from "../../db/schema.ts";

/* Lohnsteuer ohne Steuer-ID (§ 39c Abs. 1 EStG, https://www.gesetze-im-internet.de/estg/__39c.html) */

/** Kalendermonate, in denen die voraussichtlichen Merkmale gelten dürfen, einschließlich des ersten */
const VORAUSSICHTLICH_MONATE = 3;

const HINWEIS = {
  klasse6: "Steuerklasse VI, weil die Steuer-ID fehlt (§ 39c Abs. 1 Satz 1 EStG). Sobald die Merkmale abgerufen sind, rechnest du die Monate neu.",
  voraussichtlich:
    "Mit den voraussichtlichen Steuermerkmalen gerechnet, weil die Steuer-ID ohne Verschulden fehlt. Das geht höchstens drei Kalendermonate, danach gilt rückwirkend Steuerklasse VI (§ 39c Abs. 1 Satz 2 und 3 EStG).",
};

/** Fehlt die Steuer-ID, geht es nur mit Steuerklasse VI oder für drei Monate mit den voraussichtlichen Merkmalen */
export function steuerIdEntbehrlich(m: Pick<PayslipMitarbeiter, "lohn" | "ohneSteuerId">, { year, month }: { year: number; month: number }): boolean {
  if (m.ohneSteuerId === "klasse6") return m.lohn.steuerklasse === 6;
  if (m.ohneSteuerId !== "voraussichtlich") return false;
  const [jahr, erster] = m.lohn.eintritt.split("-").map(Number) as [number, number];
  return (year - jahr) * 12 + month - erster < VORAUSSICHTLICH_MONATE;
}

export const ersatzverfahrenHinweis = (m: Pick<PayslipMitarbeiter, "steuerId" | "ohneSteuerId">): string[] =>
  !m.steuerId && m.ohneSteuerId ? [HINWEIS[m.ohneSteuerId]] : [];
