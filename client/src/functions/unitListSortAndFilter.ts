import type { Unit } from "../types/domain";
import {
  compareByNameWithFallback,
  comparePreferredId,
  sortByOption,
} from "./listSortShared";

export type UnitSortOption = "unit_id_asc" | "unit_id_desc" | "unit_name_asc" | "unit_name_desc";

export const DEFAULT_UNIT_SORT: UnitSortOption = "unit_id_asc";

function compareUnitsByBusinessId(left: Unit, right: Unit): number {
  return comparePreferredId(
    left.externalUnitId,
    left.id,
    right.externalUnitId,
    right.id,
  );
}

const sortComparators: Record<UnitSortOption, (left: Unit, right: Unit) => number> = {
  unit_id_asc: (left, right) => compareUnitsByBusinessId(left, right),
  unit_id_desc: (left, right) => compareUnitsByBusinessId(right, left),
  unit_name_asc: (left, right) =>
    compareByNameWithFallback(left.name, right.name, compareUnitsByBusinessId(left, right)),
  unit_name_desc: (left, right) =>
    compareByNameWithFallback(right.name, left.name, compareUnitsByBusinessId(right, left)),
};

export function normalizeUnitSortOption(value: string | null | undefined): UnitSortOption {
  switch (value) {
    case "unit_id_desc":
    case "unit_name_asc":
    case "unit_name_desc":
    case "unit_id_asc":
      return value;
    default:
      return DEFAULT_UNIT_SORT;
  }
}

export function sortUnits(units: Unit[], sortOption: UnitSortOption): Unit[] {
  return sortByOption(units, sortOption, sortComparators);
}
