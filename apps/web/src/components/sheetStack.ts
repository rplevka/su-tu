export type MapSheetName = "filters" | "settings" | "list";

export type MapSheets = Record<MapSheetName, boolean>;

export const CLOSED_MAP_SHEETS: MapSheets = {
  filters: false,
  settings: false,
  list: false,
};

/**
 * Open one map sheet and close the other sheets. The POI sheet is tracked
 * separately by the selected POI in MapPage, which closes on any sheet open.
 */
export function onlyMapSheet(sheet: MapSheetName): MapSheets {
  return {
    filters: sheet === "filters",
    settings: sheet === "settings",
    list: sheet === "list",
  };
}

export function closeMapSheets(): MapSheets {
  return { ...CLOSED_MAP_SHEETS };
}

/** True when any map sheet (filters, settings, list) is open. */
export function mapSheetsOpen(sheets: MapSheets): boolean {
  return sheets.filters || sheets.settings || sheets.list;
}
