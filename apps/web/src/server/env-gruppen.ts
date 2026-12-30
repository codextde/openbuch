import { z } from "zod";
import { gruppenrechteLesen } from "../openbuch/rechte/gruppen.ts";

export const SSO = { OIDC_ONLY: "true" };

export const gruppenEnv = {
  OIDC_GROUP_INHABER: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Gruppe mit Inhaberrechten." }),
  OIDC_GROUP_STEUERBERATUNG: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Eigene Gruppe für den Lesezugang." }),
  OIDC_GROUP_VERTRIEB: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Optionale Gruppe für Angebote und Rechnungsentwürfe." }),
  OIDC_GROUP_RECHTE: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Für Mitarbeiter: firma-buero=buero,firma-lohn=lohn." }),
};

type Gruppen = z.infer<z.ZodObject<typeof gruppenEnv>>;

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
