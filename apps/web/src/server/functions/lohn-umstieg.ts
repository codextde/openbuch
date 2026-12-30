import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { loescheVortrag, saveUmstieg, saveVortrag, umstieg, umstiegSchema, vortragSchema } from "../modules/lohn/index.ts";
import { saveAnlass } from "../modules/sv-meldungen/index.ts";

/** Stand des Umstiegs von einem anderen Lohnprogramm */
export const getUmstieg = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => umstieg());

export const saveUmstiegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umstiegSchema)
  .handler(async ({ data, context }) => {
    await saveUmstieg(context.user.id, data);
    return { ok: true };
  });

export const saveVortragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  // systemwechsel: Das bisherige Programm meldet mit Grund 36 ab, OpenBuch ab dem Folgemonat mit Grund 13 an
  .validator(z.object({ vortrag: vortragSchema, systemwechsel: z.boolean().default(false) }))
  .handler(async ({ data: { vortrag, systemwechsel }, context }) => {
    const id = await saveVortrag(context.user.id, vortrag);
    if (systemwechsel && vortrag.art === "system" && vortrag.bisMonat && vortrag.bisMonat < 12) {
      const von = `${vortrag.jahr}-${String(vortrag.bisMonat + 1).padStart(2, "0")}-01`;
      await saveAnlass(context.user.id, { employeeId: vortrag.employeeId, art: "systemwechsel", von, bis: null });
    }
    return { id };
  });

export const loescheVortragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheVortrag(context.user.id, data.id);
    return { ok: true };
  });
