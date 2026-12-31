import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
import { vergissZugang } from "../openbuch/scanner/zugang.ts";

export const authClient = createAuthClient({
  plugins: [passkeyClient(), twoFactorClient()],
  // Vor der Anfrage: Abgemeldet zeigt der Scanner ohne Netz nichts mehr, auch wenn der Server gerade nicht antwortet
  fetchOptions: { onRequest: ({ url }) => void (String(url).endsWith("/sign-out") && vergissZugang()) },
});
