import { datumDeutsch } from "@haben/core";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { SPERRE, underSendLock } from "../elster/index.ts";
import { lstaOverview, lstaZeitraumSchema } from "./anmeldung.ts";
import { LohnError } from "./employees.ts";

export const lstaVermerkSchema = z.object({
  zeitraum: lstaZeitraumSchema,
  datum: z.iso.date("Datum im Format JJJJ-MM-TT"),
  transferTicket: z.string().trim().min(1, "Das Transferticket fehlt.").max(100),
});

/** Vermerkt eine in Mein ELSTER abgegebene Anmeldung mit den Kennzahlen, die OpenBuch gerade rechnet; danach wie eine übermittelte */
export async function vermerkeLsta(actor: string, input: z.input<typeof lstaVermerkSchema>, heute: string): Promise<void> {
  const { zeitraum, datum, transferTicket } = lstaVermerkSchema.parse(input);
  if (datum > heute) throw new LohnError("Der Tag der Abgabe liegt in der Zukunft.");
  await underSendLock(SPERRE.lsta(zeitraum), "send", () =>
    withActor(actor, async (tx) => {
      const { naechste, abgelaufen, issues, label } = await lstaOverview(zeitraum, heute, tx);
      const fehler = issues.filter((i) => i.tone === "error");
      if (fehler.length > 0) throw new LohnError(fehler.map((i) => i.text).join(" "));
      if (!naechste) throw new LohnError("Die Anmeldung ist schon abgegeben und stimmt mit den Abrechnungen überein.");
      if (!abgelaufen) throw new LohnError(`Der Zeitraum ${label} läuft noch; vermerk die Anmeldung danach.`);
      await tx.insert(schema.lstaSubmissions).values({
        year: zeitraum.year,
        zeitraum: zeitraum.zeitraum,
        berichtigt: naechste.berichtigt,
        kennzahlen: naechste.kennzahlen,
        kind: "vermerk",
        ok: true,
        code: 0,
        message: `In Mein ELSTER abgegeben am ${datumDeutsch(datum)}`,
        transferTicket,
        requestXml: "",
        responseXml: "",
        serverResponseXml: "",
      });
    }),
  );
}
