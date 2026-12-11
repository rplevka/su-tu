import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { SOUTOK_SPRING_SVG } from "../assets/soutokSpring";

export type MarkerBadge = {
  html: string;
  className: string;
  background: string;
};

const BRAND_BADGES: Record<string, { html: string; className: string }> = {
  soutok: { html: SOUTOK_LOGO_SVG, className: "brand-badge" },
  pramen: { html: SOUTOK_SPRING_SVG, className: "brand-badge" },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Resolve the marker badge for a category slug.
 * Known brand categories use their SVG artwork. Unknown slugs get a generic
 * circular badge with the escaped first letter of the slug on the category
 * color, so adding a category row never needs a web release.
 */
export function markerBadge(
  categorySlug: string,
  categoryColor: string,
): MarkerBadge {
  const brand = BRAND_BADGES[categorySlug];
  if (brand) {
    return {
      html: brand.html,
      className: brand.className,
      background: categoryColor,
    };
  }

  const letter = (categorySlug.trim().charAt(0) || "?").toUpperCase();
  return {
    html: escapeHtml(letter),
    className: "brand-badge brand-badge--generic",
    background: categoryColor,
  };
}
