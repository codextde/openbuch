import { createServerFn } from "@tanstack/react-start";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { bankschreiben, bankschreibenSchema } from "../modules/bank/index.ts";
import { today } from "../today.ts";

/** Text eines Schreibens an die Bank zu einem Umsatz, was vorher zu tun ist und bis wann */
export const getBankschreiben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(bankschreibenSchema)
  .handler(async ({ data }) => {
    const schreiben = await bankschreiben(data);
    if (!schreiben) throw new UserError("Zu diesem Umsatz gibt es dieses Schreiben nicht.");
    const { text, hinweise, bis } = schreiben;
    return { text, hinweise, bis, abgelaufen: bis !== null && bis < today() };
  });
