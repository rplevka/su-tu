// @ts-nocheck
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { CandidateSheet } from "../components/CandidateSheet";
import { fetchStagingCandidates } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => fs.readFileSync(path.join(here, "..", relative), "utf8");
const mapPage = read("routes/MapPage.tsx");
const mapView = read("components/MapView.tsx");
const filterControls = read("components/FilterControls.tsx");
const filterSheet = read("components/FilterSheet.tsx");
const candidateSheet = read("components/CandidateSheet.tsx");
const api = read("lib/api.ts");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("admin map candidates", () => {
  it("exposes the compact pending candidates endpoint", async () => {
    expect(api).toContain("/admin/staging/candidates");
    const fetchMock = vi.fn(async (url: unknown) => {
      expect(String(url)).toContain("/admin/staging/candidates");
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 9,
              name: "Punkva",
              category_slug: "pramen",
              confidence: "low",
              lon: 16.7297,
              lat: 49.3724,
              source: "osm",
            },
          ],
          total: 1,
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchStagingCandidates();
    expect(data.total).toBe(1);
    expect(data.items[0].id).toBe(9);
  });

  it("shows the candidate toggle in the admin filter only", () => {
    expect(filterControls).toContain('data-testid="filter-show-candidates"');
    expect(filterControls).toContain("isAdmin && onShowCandidatesChange");
    expect(filterControls).toContain('t("filter.showCandidates")');
    expect(filterControls).toContain('t("filter.candidatesHint")');
    expect(filterSheet).toContain("onShowCandidatesChange?.(false)");
    expect(mapPage).toContain("isAdmin={isAdmin}");
    expect(mapPage).toContain("showCandidates={showCandidates}");
    expect(mapPage).toContain("fetchStagingCandidates");
    expect(mapPage).toContain("enabled: authed && isAdmin && showCandidates");
  });

  it("renders candidates as translucent orange map layer points", () => {
    expect(mapView).toContain('"candidate-points"');
    expect(mapView).toContain('"candidate-points-circle"');
    expect(mapView).toContain('"circle-color": "#f97316"');
    expect(mapView).toContain('"circle-opacity": 0.55');
    expect(mapView).toContain('map.on("click", "candidate-points-circle"');
    expect(mapView).toContain("onSelectCandidate");
    expect(mapPage).toContain("candidates={candidatePoints}");
    expect(mapPage).toContain("onSelectCandidate={handleSelectCandidate}");
  });

  it("shows approve and reject actions in the candidate dialog", () => {
    expect(candidateSheet).toContain('t("admin.approve")');
    expect(candidateSheet).toContain('t("admin.reject")');
    const html = renderToStaticMarkup(
      <CandidateSheet
        candidate={{
          id: 9,
          name: "Punkva",
          category_slug: "pramen",
          confidence: "low",
          lon: 16.7297,
          lat: 49.3724,
          source: "osm",
          source_id: "osm:relation:10612324",
          reason: "low_confidence_stream_source",
        }}
        onClose={() => undefined}
        onApprove={() => undefined}
        onReject={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="candidate-sheet"');
    expect(html).toContain('data-testid="candidate-approve"');
    expect(html).toContain('data-testid="candidate-reject"');
    expect(html).toContain("Schvalit");
    expect(html).toContain("Zamitnout");
  });

  it("wires review actions and refreshes pois plus candidates", () => {
    expect(mapPage).toContain("CandidateSheet");
    expect(mapPage).toContain("reviewStaging");
    expect(mapPage).toContain("reviewStaging(selectedCandidate.id, action)");
    expect(mapPage).toContain('queryClient.invalidateQueries({ queryKey: ["pois"] })');
    expect(mapPage).toContain(
      'queryClient.invalidateQueries({ queryKey: ["admin", "staging", "candidates"] })',
    );
  });
});
