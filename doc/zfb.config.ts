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
    ],
    defaultLocaleOnlyPrefixes: ["/docs/claude/"],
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
