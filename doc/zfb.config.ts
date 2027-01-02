import { defineConfig } from "zfb/config";
import { zudoDoc } from "@takazudo/zudo-doc/config";

export default defineConfig(
  zudoDoc({
    siteName: "zudo-image-tweaker",
    siteDescription:
      "A sharp-based image-tweaking toolkit with eleven focused subpath modules.",
    siteUrl: "https://zudo-image-tweaker.takazudomodular.com",
    base: "/",
    githubUrl: "https://github.com/zudolab/zudo-image-tweaker",
    favicon: {
      svg: "/favicon.svg",
      ico: "/favicon.ico",
      png32: "/favicon-32x32.png",
      png16: "/favicon-16x16.png",
    },
    metaTags: {
      description: true,
      keywords: false,
      ogImage: "/img/social-card.png",
      ogSiteName: true,
      twitterCard: "summary_large_image",
    },
    llmsTxt: true,
    imageEnlarge: true,
    dynamicPageTransition: true,
    chromeBindingsModule: "./src/chrome-bindings.ts",
    docSources: [
      { id: "claude", preset: "claude-code", root: "../.claude", scanRoot: ".." },
      // CLAUDE.md and the entries in .claude/skills only point to these files, and the
      // generator does not expand `@AGENTS.md`, so they are published as they are.
      {
        id: "agents",
        title: "Shared agent instructions",
        mappings: [
          { id: "instructions", root: "..", include: ["AGENTS.md", "doc/AGENTS.md"], to: "instructions", format: "markdown" },
          { id: "skills", root: "../.agents/skills", include: ["*/SKILL.md"], to: "skills", format: "skill" },
        ],
      },
    ],
    defaultLocaleOnlyPrefixes: ["/docs/claude/", "/docs/agents/"],
    headerNav: [
      {
        label: "Getting Started",
        path: "/docs/getting-started",
        categoryMatch: "getting-started",
      },
      {
        label: "Guides",
        path: "/docs/guides",
        categoryMatch: "guides",
      },
      {
        label: "Claude",
        path: "/docs/claude",
        categoryMatch: "claude",
      },
      {
        label: "Agents",
        path: "/docs/agents",
        categoryMatch: "agents",
      },
      {
        label: "Reference",
        path: "/docs/reference",
        categoryMatch: "reference",
      },
    ],
    headerRightItems: [
      {
        type: "component",
        component: "github-link",
      },
      {
        type: "component",
        component: "theme-toggle",
      },
      {
        type: "component",
        component: "search",
      },
    ],
  }),
);
