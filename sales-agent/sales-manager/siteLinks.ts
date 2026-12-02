import { config } from "../config/env.js";
import { fetchCatalog } from "./siteApi.js";

export type SitePurpose = "book" | "customs" | "browse";

export type SiteLinks = Partial<Record<SitePurpose, string>>;

const PURPOSES: readonly SitePurpose[] = ["book", "customs", "browse"];

function absoluteOnSite(baseUrl: string, path: unknown): string | undefined {
  if (typeof path !== "string") return undefined;
  const trimmed = path.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  if (/\s/.test(trimmed)) return undefined;
  try {
    const base = new URL(baseUrl);
    const url = new URL(trimmed, base);
    return url.origin === base.origin ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds clickable buyer-facing URLs from the site's own route table
 * (`catalog.site_paths`) and the canonical site base URL.
 */
export function buildSiteLinks(baseUrl: string, sitePaths: unknown): SiteLinks {
  const links: SiteLinks = {};
  if (!sitePaths || typeof sitePaths !== "object") return links;
  const paths = sitePaths as Record<string, unknown>;
  for (const purpose of PURPOSES) {
    const url = absoluteOnSite(baseUrl, paths[purpose]);
    if (url) links[purpose] = url;
  }
  return links;
}

export function siteLinksFromCatalogData(
  data: unknown,
  baseUrl: string = config.siteBaseUrl
): SiteLinks {
  if (!data || typeof data !== "object") return {};
  const catalog = (data as { catalog?: unknown }).catalog;
  if (!catalog || typeof catalog !== "object") return {};
  return buildSiteLinks(
    baseUrl,
    (catalog as { site_paths?: unknown }).site_paths
  );
}

export async function resolveSiteLinks(): Promise<SiteLinks> {
  const result = await fetchCatalog();
  return result.ok ? siteLinksFromCatalogData(result.data) : {};
}

export async function resolveSitePath(
  purpose: SitePurpose
): Promise<string | undefined> {
  const url = (await resolveSiteLinks())[purpose];
  return url ? new URL(url).pathname : undefined;
}
