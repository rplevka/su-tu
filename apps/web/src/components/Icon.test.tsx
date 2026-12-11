import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ICON_PATHS } from "@su-tu/shared";
import { Icon } from "./Icon";

describe("Icon", () => {
  it("renders a 24 by 24 Material-style path for the requested name", () => {
    const html = renderToStaticMarkup(<Icon name="search" />);
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain(`d="${ICON_PATHS.search}"`);
    expect(html).toContain('width="22"');
    expect(html).toContain('height="22"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).toContain('fill="currentColor"');
  });

  it("accepts size, color, and className", () => {
    const html = renderToStaticMarkup(
      <Icon name="gear" size={44} color="#1e40af" className="test-icon" />,
    );
    expect(html).toContain('class="test-icon"');
    expect(html).toContain('width="44"');
    expect(html).toContain('height="44"');
    expect(html).toContain('fill="#1e40af"');
    expect(html).toContain(`d="${ICON_PATHS.gear}"`);
  });
});
