import { defineChromeBindings } from "@takazudo/zudo-doc/chrome-bindings";
import type { SidebarsConfig } from "@takazudo/zudo-doc/sidebar-utils";

export const chromeBindings = defineChromeBindings({
  sidebarsConfig: {
    "getting-started": { items: [], scopeRoot: "configured" },
    guides: { items: [], scopeRoot: "configured" },
    claude: { items: [], scopeRoot: "configured" },
    agents: { items: [], scopeRoot: "configured" },
    reference: { items: [], scopeRoot: "configured" },
  } satisfies SidebarsConfig,
});
