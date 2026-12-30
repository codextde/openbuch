import { createFileRoute } from "@tanstack/react-router";
import { protokollCsv, protokollFilterSchema } from "../../server/modules/protokoll/index.ts";
import { requireUser } from "../../server/rollen.ts";
import { today } from "../../server/today.ts";

/** Änderungsprotokoll als CSV mit den Filtern der Seite, höchstens 20.000 Einträge; nur für Inhaber */
export const Route = createFileRoute("/api/aenderungsprotokoll")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const filter = protokollFilterSchema.omit({ vor: true }).safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!filter.success) return new Response("Ungültiger Filter", { status: 400 });
        const teile = protokollCsv(filter.data);
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { value, done } = await teile.next();
            if (done) controller.close();
            else controller.enqueue(value);
          },
          cancel: async () => void (await teile.return(undefined)),
        });
        return new Response(body, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="Aenderungsprotokoll-${today()}.csv"`,
            "Cache-Control": "private, no-store",
          },
        });
      },
    },
  },
});
