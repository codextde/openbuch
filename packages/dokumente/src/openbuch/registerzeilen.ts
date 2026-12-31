import { branchText, type LegalInfo } from "@haben/core";
import type { Texts } from "../i18n.ts";

/** Register der Gesellschaft; bei einer ausländischen das im Gründungsstaat, darunter ihre deutsche Zweigniederlassung */
export function registerzeilen(info: LegalInfo, legal: Texts["legal"]): string[] {
  const register = [info.registerCourt, info.registerNumber].filter(Boolean).join(", ");
  return [
    // Ohne Gericht steht die Nummer für sich, z. B. „HRB 12345 HB“
    info.registerCourt ? `${info.branch ? legal.register : legal.registerCourt}: ${register}` : register,
    info.branch ? `${legal.branch}: ${branchText(info)}` : "",
  ];
}
