import type { z } from "zod";
import { gruppenrechteLesen } from "../openbuch/rechte/gruppen.ts";

type Gruppen = { OIDC_GROUP_INHABER?: string; OIDC_GROUP_STEUERBERATUNG?: string; OIDC_GROUP_VERTRIEB?: string; OIDC_GROUP_RECHTE?: string };

/** Die Gruppen der Rollen im SSO-Modus: exakt verglichen, deshalb ohne Leerzeichen am Rand, und jede eine eigene */
export function pruefeGruppen(value: Gruppen, ctx: z.RefinementCtx) {
  const felder = ["OIDC_GROUP_INHABER", "OIDC_GROUP_STEUERBERATUNG", "OIDC_GROUP_VERTRIEB"] as const;
  felder.forEach((field, i) => {
    const group = value[field];
    if (!group) return;
    if (group !== group.trim()) ctx.addIssue({ code: "custom", path: [field], message: "ohne Leerzeichen am Anfang oder Ende" });
    for (const frueher of felder.slice(0, i)) {
      if (group === value[frueher]) ctx.addIssue({ code: "custom", path: [field], message: `muss sich von ${frueher} unterscheiden` });
    }
  });
  const rechte = gruppenrechteLesen(value.OIDC_GROUP_RECHTE);
  const falsch = (message: string) => ctx.addIssue({ code: "custom", path: ["OIDC_GROUP_RECHTE"], message });
  if (rechte === null) falsch("Liste aus Gruppe=Vorlage mit den Vorlagen belege, buero, buchhaltung, lesen und lohn, durch Komma getrennt");
  for (const field of felder) if (rechte?.some(({ gruppe }) => gruppe === value[field])) falsch(`muss sich von ${field} unterscheiden`);
}
