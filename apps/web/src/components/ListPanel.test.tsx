import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Category, PoiFeature } from "../lib/api";
import { FilterControls } from "./FilterControls";
import { ListPanel } from "./ListPanel";

// Keep the pure element-tree callback test free of the app i18n provider.
vi.mock("../i18n/LanguageContext", () => ({
  useI18n: () => ({
    locale: "cs",
    setLocale: () => {},
    t: (key: string) => key,
  }),
}));

const here = path.dirname(fileURLToPath(import.meta.url));
const listPanelPath = path.join(here, "ListPanel.tsx");
const filterControlsPath = path.join(here, "FilterControls.tsx");

const categories: Category[] = [
  {
    id: 1,
    slug: "soutok",
    name: "Soutok",
    name_en: "Confluence",
    icon: "confluence",
    color: "#1e40af",
    sort_order: 1,
    config: {},
    is_enabled: true,
  },
  {
    id: 2,
    slug: "pramen",
    name: "Pramen",
    name_en: "Spring",
    icon: "spring",
    color: "#0f766e",
    sort_order: 2,
    config: {},
    is_enabled: true,
  },
];

const pois: PoiFeature[] = [
  {
    type: "Feature",
    geometry: { type: "Point", coordinates: [14.3571, 49.9942] },
    properties: {
      id: 1,
      slug: "soutok-vltavy-a-berounky",
      name: "Soutok Vltavy a Berounky",
      category_id: 1,
      category_slug: "soutok",
      source: "osm",
      confidence: "high",
      status: "published",
      metadata: {},
    },
  },
];

const baseProps = {
  pois,
  visitedIds: new Set<number>(),
  userPos: null,
  categories,
  search: "",
  category: null,
  collected: "all" as const,
  isAuthed: true,
  onSearchChange: () => {},
  onCategoryChange: () => {},
  onCollectedChange: () => {},
  onSelect: () => {},
  onClose: () => {},
};

function render(overrides: Partial<typeof baseProps> = {}) {
  return renderToStaticMarkup(<ListPanel {...baseProps} {...overrides} />);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function findAll(node: ReactNode, predicate: (element: ReactElement<any>) => boolean): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const walk = (child: any) => {
    if (child == null) return;
    if (Array.isArray(child)) {
      child.forEach(walk);
      return;
    }
    if (!isValidElement(child)) return;
    const element = child as ReactElement<any>;
    if (predicate(element)) found.push(element);
    walk(element.props.children);
  };
  walk(node);
  return found;
}

function byTestId(node: ReactNode, testId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matches = findAll(node, (element) => (element.props as any)["data-testid"] === testId);
  if (matches.length !== 1) {
    throw new Error(`expected one element with data-testid ${testId}, got ${matches.length}`);
  }
  return matches[0];
}

describe("ListPanel", () => {
  it("renders the compact search, category, and collected controls", () => {
    const html = render();
    expect(html).toContain('data-testid="filter-search"');
    expect(html).toContain('data-testid="chip-all"');
    expect(html).toContain('data-testid="chip-soutok"');
    expect(html).toContain('data-testid="chip-pramen"');
    expect(html).toContain('data-testid="collected-all"');
    expect(html).toContain('data-testid="collected-collected"');
    expect(html).toContain('data-testid="collected-not-collected"');
  });

  it("renders a phone back button and keeps the map visible behind the panel", () => {
    const html = render();
    expect(html).toContain('data-testid="list-back"');
    const src = fs.readFileSync(listPanelPath, "utf8");
    expect(src).toContain("backdrop={false}");
  });

  it("forwards filter callbacks and invokes them from the shared controls", () => {
    const onSearchChange = vi.fn();
    const onCategoryChange = vi.fn();
    const onCollectedChange = vi.fn();

    const panel = ListPanel({
      ...baseProps,
      onSearchChange,
      onCategoryChange,
      onCollectedChange,
    });
    const controlsElement = findAll(panel, (element) => element.type === FilterControls)[0];
    expect(controlsElement).toBeTruthy();
    expect(controlsElement.props.onSearchChange).toBe(onSearchChange);
    expect(controlsElement.props.onCategoryChange).toBe(onCategoryChange);
    expect(controlsElement.props.onCollectedChange).toBe(onCollectedChange);

    const controlsTree = (FilterControls as unknown as (props: Record<string, unknown>) => ReactNode)(
      controlsElement.props as Record<string, unknown>,
    );

    const input = byTestId(controlsTree, "filter-search");
    (input.props as { onChange: (event: { target: { value: string } }) => void }).onChange({
      target: { value: "vltava" },
    });
    expect(onSearchChange).toHaveBeenCalledWith("vltava");

    (byTestId(controlsTree, "chip-soutok").props as { onClick: () => void }).onClick();
    expect(onCategoryChange).toHaveBeenCalledWith("soutok");

    (byTestId(controlsTree, "collected-collected").props as { onClick: () => void }).onClick();
    expect(onCollectedChange).toHaveBeenCalledWith("collected");
  });

  it("keeps the same controls bound in the filter sheet source", () => {
    const src = fs.readFileSync(listPanelPath, "utf8");
    expect(src).toContain("onSearchChange={onSearchChange}");
    expect(src).toContain("onCategoryChange={onCategoryChange}");
    expect(src).toContain("onCollectedChange={onCollectedChange}");
    expect(fs.existsSync(filterControlsPath)).toBe(true);
  });
});
