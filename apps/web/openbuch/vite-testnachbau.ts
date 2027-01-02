import type { Plugin } from "vite";

/**
 * Ein nachgebautes fiskaly, ein Drucker mit TSE oder ein Kartengerät gehört nur in Tests. Käme einer davon in die App, die
 * ausgeliefert wird, ließe sich damit an der TSE vorbei verkaufen (§ 146a Abs. 1 Satz 5, § 146c AO): Dann bricht der Build ab.
 */
export function ohneTestnachbau(): Plugin {
  return {
    name: "openbuch-ohne-testnachbau",
    apply: "build",
    enforce: "pre",
    load: {
      filter: { id: /\/ladenkasse\/test\// },
      handler(id) {
        throw new Error(`${id} ist nur für Tests und darf nicht in die App.`);
      },
    },
  };
}
