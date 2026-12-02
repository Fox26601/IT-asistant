import {
  SchemaType,
  type ResponseSchema,
  type Schema,
} from "@google/generative-ai";
import {
  buildCreatorDirectory,
  creatorNamesByFormat,
  creatorsForFormat,
  isCreatorFormat,
  type CreatorFormat,
  type DirectoryEntry,
} from "../creators.js";
import { fetchCatalog } from "../siteApi.js";
import { siteLinksFromCatalogData, type SiteLinks } from "../siteLinks.js";

export type Grounding = {
  available: boolean;
  directory: DirectoryEntry[];
  links: SiteLinks;
};

export type FormatGrounding = {
  format: CreatorFormat;
  allowed: string[];
};

export function groundingFromCatalogData(data: unknown): Grounding {
  const catalog =
    data && typeof data === "object"
      ? (data as { catalog?: unknown }).catalog
      : undefined;
  if (!catalog || typeof catalog !== "object") {
    return { available: false, directory: [], links: {} };
  }
  return {
    available: true,
    directory: buildCreatorDirectory(catalog),
    links: siteLinksFromCatalogData(data),
  };
}

export async function loadGrounding(): Promise<Grounding> {
  const result = await fetchCatalog();
  return result.ok
    ? groundingFromCatalogData(result.data)
    : { available: false, directory: [], links: {} };
}

export function formatGrounding(
  g: Grounding,
  format: unknown
): FormatGrounding | null {
  if (!g.available || !isCreatorFormat(format)) return null;
  return {
    format,
    allowed: creatorsForFormat(g.directory, format).map((e) => e.name),
  };
}

const LINK_LABELS: Record<keyof SiteLinks, string> = {
  book: "booking page (personal meetings and webcam sessions, checkout)",
  customs: "custom video order page",
  browse: "creator browse page",
};

/** Per-turn facts from site data; the model must use them verbatim. */
export function groundingInstruction(
  g: Grounding,
  active: FormatGrounding | null
): string {
  const lines: string[] = ["Site facts for this turn (from live site data):"];
  const linkLines = (Object.keys(LINK_LABELS) as (keyof SiteLinks)[])
    .filter((k) => g.links[k])
    .map((k) => `- ${LINK_LABELS[k]}: ${g.links[k]}`);
  if (linkLines.length) {
    lines.push("Links (copy verbatim when pointing the buyer to the site):");
    lines.push(...linkLines);
  } else {
    lines.push(
      "Links: unavailable right now. Do not write any link or path; tell the buyer to use the website."
    );
  }
  if (!g.available) {
    lines.push(
      "Creator availability: unavailable right now. Do not name creators; say you will check."
    );
  } else {
    const byFormat = creatorNamesByFormat(g.directory);
    lines.push(
      `Creators by format: personal=[${byFormat.personal.join(", ")}] webcam=[${byFormat.webcam.join(", ")}] customs=[${byFormat.customs.join(", ")}]`
    );
  }
  if (active) {
    lines.push(
      active.allowed.length
        ? `Chosen format: ${active.format}. Allowed creators for it: ${active.allowed.join(", ")}. Name no one else.`
        : `Chosen format: ${active.format}. No creator is available for it: say so plainly and offer the formats that do have creators.`
    );
  }
  return lines.join("\n");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Known creator names (from site data) that appear in the text as whole words. */
export function mentionedNames(text: string, names: string[]): string[] {
  return names.filter((name) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`,
      "iu"
    ).test(text)
  );
}

export function disallowedMentions(
  text: string,
  g: Grounding,
  active: FormatGrounding | null
): string[] {
  if (!active) return [];
  const allowed = new Set(active.allowed.map((n) => n.toLowerCase()));
  const known = g.directory.map((e) => e.name);
  return mentionedNames(text, known).filter(
    (n) => !allowed.has(n.toLowerCase())
  );
}

/**
 * Final-answer schema. Creators the answer offers are an enum of the names
 * allowed for the chosen format, taken from site data.
 */
export function groundedReplySchema(allowed: string[]): ResponseSchema {
  const properties: Record<string, Schema> = {
    reply: {
      type: SchemaType.STRING,
      description: "Message to the buyer, in the buyer's language",
    },
  };
  if (allowed.length) {
    properties.creators_offered = {
      type: SchemaType.ARRAY,
      description: "Every creator named in reply; empty if none",
      items: { type: SchemaType.STRING, format: "enum", enum: allowed },
    };
  }
  return {
    type: SchemaType.OBJECT,
    properties,
    required: allowed.length ? ["reply", "creators_offered"] : ["reply"],
  };
}

export function checkoutLine(links: SiteLinks): string {
  const parts = [links.book, links.customs].filter(Boolean);
  return parts.length
    ? `Checkout is on the website: ${parts.join(" or ")}`
    : "Checkout is on the website.";
}
