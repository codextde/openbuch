import { useRouteContext } from "@tanstack/react-router";

/** Ob der Zugang Kontakte pflegen darf: Aufgaben, Kommentare und Zeitleiste sehen nur Inhaber. Der Server prüft unabhängig davon */
export const useInhaber = (): boolean => useRouteContext({ from: "/_app", select: ({ user }) => user.role === "inhaber" });
