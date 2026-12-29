// Keep paths visible to ZFB's route scanner and use the same bindings as injected routes.
import type { DocPageBaseProps } from "@takazudo/zudo-doc/doc-page-props";
import type { PageContext, PathsContext, StaticPropsContext } from "@takazudo/zfb/content";
import { routeContext } from "virtual:zudo-doc-route-context";
import {
  getDocPageStaticProps,
  type RouteContextPayload,
} from "@takazudo/zudo-doc/route-context";
import { createChromeLoader } from "@takazudo/zudo-doc/chrome";
import { chromeBindings } from "virtual:zudo-doc-chrome-bindings";

const ctx = routeContext as unknown as RouteContextPayload;
const loadPage = createChromeLoader(ctx, chromeBindings);

export const frontmatter = { title: "Docs" };

export async function paths({ content }: PathsContext) {
  const { routeCtx } = await loadPage(content);
  const locale = routeCtx.defaultLocale;
  const source = routeCtx.resolveNavSource(locale, undefined);
  return routeCtx.buildDocRouteEntries({
    source,
    locale,
    routeSig: `docs;${locale}`,
  }).map((item) => ({
    params: { slug: item.slugParams },
    props: item.props,
  }));
}

export const getStaticProps = (context: StaticPropsContext) =>
  getDocPageStaticProps(context, ctx.settings);

export default async function DocsPage(props: DocPageBaseProps, { content }: PageContext) {
  const { chrome } = await loadPage(content);
  return chrome.renderDocPage(props, {
    locale: ctx.settings.defaultLocale,
    docHistoryContentDir: ctx.settings.docsDir,
  });
}
