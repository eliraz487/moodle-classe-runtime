import { useMemo, useState } from "react";
import { Card, Empty, Image, Input, Select, Space, Spin, Typography } from "antd";
import type { Unit } from "../../types/domain";
import type { UnitSortOption } from "../../functions/unitListSortAndFilter";

const IMAGE_FALLBACK =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 480 270'><rect width='480' height='270' fill='%23e2e8f0'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' fill='%2364748b' font-family='Rubik, Segoe UI, sans-serif' font-size='18'>No Image</text></svg>",
  );

type UnitSelectorProps = {
  units: Unit[];
  selectedUnitId: string;
  loading: boolean;
  searchQuery: string;
  sortOption: UnitSortOption;
  onSearchQueryChange: (nextQuery: string) => void;
  onSortOptionChange: (nextSort: UnitSortOption) => void;
  onSelectUnit: (unitId: string) => void;
};

type UnitCardImageProps = {
  imageUrl?: string;
  alt: string;
};

type UnitGroup = {
  key: string;
  title: string;
  units: Unit[];
  className?: string;
};

type PoetrySubgroup = {
  key: string;
  title: string;
  units: Unit[];
};

function formatKnownCount(count: number | null | undefined, label: string): string | null {
  if (typeof count !== "number") {
    return null;
  }

  return `${count} ${label}`;
}

function UnitCardImage(props: UnitCardImageProps) {
  if (!props.imageUrl) {
    return <div className="unit-selector__card-image unit-selector__card-image--placeholder" />;
  }

  return (
    <Image
      className="unit-selector__card-image"
      src={props.imageUrl}
      alt={props.alt}
      preview={false}
      fallback={IMAGE_FALLBACK}
    />
  );
}

const sortOptions: Array<{ label: string; value: UnitSortOption }> = [
  { label: "ID עסקי עולה", value: "unit_id_asc" },
  { label: "ID עסקי יורד", value: "unit_id_desc" },
  { label: "שם א-ת", value: "unit_name_asc" },
  { label: "שם ת-א", value: "unit_name_desc" },
];

function normalizeGenre(value: string | undefined): string {
  return (value ?? "").trim();
}

function normalizeCategoryName(value: string | undefined): string {
  return (value ?? "").trim();
}

function getUnitDisplayTitle(unit: Unit): string {
  return unit.workTitle?.trim() || unit.name;
}

function toCanonicalGenre(value: string | undefined): string {
  const genre = normalizeGenre(value);

  if (!genre) {
    return "";
  }

  if (genre.includes("סיפור") && genre.includes("קצר")) {
    return "סיפור קצר";
  }

  if (genre.includes("רומאן") || genre.includes("רומן")) {
    return "רומאן";
  }

  if (genre.includes("שירה")) {
    return "שירה";
  }

  if (genre.includes("דרמה")) {
    return "דרמה";
  }

  if (genre.includes("הדרכ")) {
    return "הדרכה";
  }

  if (genre.includes("רפלקט") || genre.includes("מיומנ") || genre.includes("כלים")) {
    return "הדרכה";
  }

  return genre;
}

function compareUnitsByDisplayTitle(left: Unit, right: Unit): number {
  return getUnitDisplayTitle(left).localeCompare(getUnitDisplayTitle(right), "he");
}

function buildCategoryGroups(units: Unit[]): UnitGroup[] {
  const byCategory = new Map<string, Unit[]>();

  units.forEach((unit) => {
    const categoryName = normalizeCategoryName(unit.categoryName) || "ללא קטגוריה";
    const existing = byCategory.get(categoryName) ?? [];
    if (existing.length === 0) {
      byCategory.set(categoryName, existing);
    }
    existing.push(unit);
  });

  return Array.from(byCategory.entries())
    .sort(([leftCategory], [rightCategory]) => leftCategory.localeCompare(rightCategory, "he"))
    .map(([categoryName, groupedUnits]) => ({
      key: `category:${categoryName}`,
      title: categoryName,
      units: groupedUnits.slice().sort(compareUnitsByDisplayTitle),
      className: "unit-selector__group--category",
    }));
}

function extractTrailingNumber(value: string | undefined): number | null {
  const match = String(value ?? "").trim().match(/(\d+)\s*$/u);
  if (!match?.[1]) {
    return null;
  }

  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) ? parsed : null;
}

function compareUnitsByClusterAndPair(left: Unit, right: Unit): number {
  const leftCluster = left.cluster?.trim() ?? "";
  const rightCluster = right.cluster?.trim() ?? "";
  if (leftCluster && rightCluster) {
    const clusterCompare = leftCluster.localeCompare(rightCluster, "he");
    if (clusterCompare !== 0) {
      return clusterCompare;
    }
  } else if (leftCluster) {
    return -1;
  } else if (rightCluster) {
    return 1;
  }

  const leftPairNumber = extractTrailingNumber(left.pair);
  const rightPairNumber = extractTrailingNumber(right.pair);
  if (leftPairNumber !== null && rightPairNumber !== null && leftPairNumber !== rightPairNumber) {
    return leftPairNumber - rightPairNumber;
  }

  const leftPair = left.pair?.trim() ?? "";
  const rightPair = right.pair?.trim() ?? "";
  if (leftPair && rightPair) {
    const pairCompare = leftPair.localeCompare(rightPair, "he");
    if (pairCompare !== 0) {
      return pairCompare;
    }
  } else if (leftPair) {
    return -1;
  } else if (rightPair) {
    return 1;
  }

  return left.name.localeCompare(right.name, "he");
}

function buildPoetrySubgroups(units: Unit[]): PoetrySubgroup[] {
  const byPlacement = new Map<string, Unit[]>();

  units
    .slice()
    .sort(compareUnitsByClusterAndPair)
    .forEach((unit) => {
      const cluster = unit.cluster?.trim() ?? "";
      const pair = unit.pair?.trim() ?? "";
      const key = cluster || pair ? `${cluster}::${pair}` : "without-placement";
      const title =
        cluster && pair
          ? `${cluster} · ${pair}`
          : cluster
            ? cluster
            : pair
              ? pair
              : "ללא מקבץ וצמד";
      const existing = byPlacement.get(key) ?? [];
      if (existing.length === 0) {
        byPlacement.set(key, existing);
        (existing as Unit[] & { title?: string }).title = title;
      }
      existing.push(unit);
    });

  return Array.from(byPlacement.entries()).map(([key, groupedUnits]) => ({
    key,
    title: (groupedUnits as Unit[] & { title?: string }).title ?? key,
    units: groupedUnits,
  }));
}

export function UnitSelector(props: UnitSelectorProps) {
  const [activeGroupKey, setActiveGroupKey] = useState("all");

  const groups = useMemo(() => {
    const hasExplicitCategories = props.units.some((unit) => normalizeCategoryName(unit.categoryName));
    if (hasExplicitCategories) {
      return buildCategoryGroups(props.units);
    }

    const poetryUnits = props.units
      .filter((unit) => toCanonicalGenre(unit.genre) === "שירה")
      .sort(compareUnitsByClusterAndPair);
    const dramaUnits = props.units.filter((unit) => toCanonicalGenre(unit.genre) === "דרמה");
    const shortStoryUnits = props.units.filter((unit) => toCanonicalGenre(unit.genre) === "סיפור קצר");
    const novelUnits = props.units.filter((unit) => toCanonicalGenre(unit.genre) === "רומאן");
    const guidanceUnits = props.units.filter((unit) => toCanonicalGenre(unit.genre) === "הדרכה");
    const otherUnits = props.units.filter((unit) => {
      const genre = toCanonicalGenre(unit.genre);
      return (
        genre !== "שירה" &&
        genre !== "דרמה" &&
        genre !== "סיפור קצר" &&
        genre !== "רומאן" &&
        genre !== "הדרכה"
      );
    });

    const nextGroups: UnitGroup[] = [
      { key: "poetry", title: "שירה", units: poetryUnits, className: "unit-selector__group--poetry" },
      { key: "drama", title: "דרמה", units: dramaUnits, className: "unit-selector__group--drama" },
      {
        key: "short-story",
        title: "סיפור קצר",
        units: shortStoryUnits,
        className: "unit-selector__group--short-story",
      },
      { key: "novel", title: "רומאן", units: novelUnits, className: "unit-selector__group--novel" },
      { key: "guidance", title: "הדרכה", units: guidanceUnits, className: "unit-selector__group--guidance" },
    ];

    if (otherUnits.length > 0) {
      nextGroups.push({ key: "other", title: "יחידות נוספות", units: otherUnits });
    }

    return nextGroups;
  }, [props.units]);

  const visibleGroups =
    activeGroupKey === "all" || !groups.some((group) => group.key === activeGroupKey)
      ? groups
      : groups.filter((group) => group.key === activeGroupKey);
  const poetrySubgroups = useMemo(
    () => buildPoetrySubgroups(groups.find((group) => group.key === "poetry")?.units ?? []),
    [groups],
  );
  const usesCategoryGroups = groups.some((group) => group.key.startsWith("category:"));

  const renderUnitCard = (unit: Unit) => {
    const isActive = unit.id === props.selectedUnitId;
    const stats = [
      formatKnownCount(unit.lessonCount, "שיעורים"),
      formatKnownCount(unit.taskCount, "משימות"),
    ].filter((value): value is string => Boolean(value));

    return (
      <Card
        key={unit.id}
        hoverable
        className={`unit-selector__card${isActive ? " unit-selector__card--active" : ""}`}
        styles={{ body: { padding: 0 } }}
        onClick={() => props.onSelectUnit(unit.id)}
        cover={<UnitCardImage imageUrl={unit.imageUrl} alt={unit.name} />}
      >
        <div className="unit-selector__card-body">
          <div className="unit-selector__card-topline">
            <span className="unit-selector__card-genre">
              {normalizeCategoryName(unit.categoryName) || toCanonicalGenre(unit.genre) || "יחידה"}
            </span>
            <span className="unit-selector__card-id">UID {unit.externalUnitId || unit.id}</span>
          </div>
          {unit.cluster || unit.pair ? (
            <div className="unit-selector__card-stats">
              {[unit.cluster, unit.pair].filter(Boolean).map((value) => (
                <span key={`${unit.id}:${value}`}>{value}</span>
              ))}
            </div>
          ) : null}
          <Typography.Title level={5} className="unit-selector__card-title">
            {getUnitDisplayTitle(unit)}
          </Typography.Title>
          <div className="unit-selector__card-stats">
            {stats.length > 0 ? (
              stats.map((stat) => <span key={`${unit.id}:${stat}`}>{stat}</span>)
            ) : (
              <span>ספירות לא זמינות</span>
            )}
          </div>
        </div>
      </Card>
    );
  };

  return (
    <section className="unit-selector panel">
      <div className="panel__head">
        <Typography.Title level={4} className="panel__title">
          יחידות לימוד
        </Typography.Title>
        <span className="unit-selector__count">{props.units.length} יחידות</span>
      </div>

      <div className="unit-selector__controls">
        <Input.Search
          allowClear
          value={props.searchQuery}
          onChange={(event) => props.onSearchQueryChange(event.target.value)}
          placeholder="חיפוש לפי externalUnitId"
          className="unit-selector__search"
        />

        <Space className="unit-selector__sort-wrap" size={8}>
          <Typography.Text className="unit-selector__sort-label">מיון:</Typography.Text>
          <Select<UnitSortOption>
            value={props.sortOption}
            options={sortOptions}
            onChange={(value) => props.onSortOptionChange(value)}
            className="unit-selector__sort"
          />
        </Space>
      </div>

      <div className="unit-selector__filters">
        <button
          type="button"
          className={`unit-selector__filter${activeGroupKey === "all" ? " unit-selector__filter--active" : ""}`}
          onClick={() => setActiveGroupKey("all")}
        >
          {usesCategoryGroups ? "כל הקטגוריות" : "כל הז׳אנרים"}
        </button>
        {groups
          .filter((group) => group.units.length > 0)
          .map((group) => (
            <button
              key={group.key}
              type="button"
              className={`unit-selector__filter${activeGroupKey === group.key ? " unit-selector__filter--active" : ""}`}
              onClick={() => setActiveGroupKey(group.key)}
            >
              {group.title} · {group.units.length}
            </button>
          ))}
      </div>

      {props.loading ? (
        <div className="unit-selector__loading">
          <Spin />
        </div>
      ) : null}

      {!props.loading && props.units.length === 0 ? (
        <Empty className="unit-selector__empty-state" description="לא נמצאו יחידות עבור ה-dataset שנבחר." />
      ) : null}

      {!props.loading && props.units.length > 0 ? (
        <div className="unit-selector__groups">
          {visibleGroups.map((group) => {
            if (group.units.length === 0) {
              return null;
            }

            if (group.key === "poetry") {
              return (
                <section
                  key={group.title}
                  className={`unit-selector__group${group.className ? ` ${group.className}` : ""}`}
                >
                  <div className="unit-selector__group-head">
                    <Typography.Title level={5} className="unit-selector__group-title">
                      {group.title}
                    </Typography.Title>
                    <span className="unit-selector__group-count">{group.units.length} יחידות</span>
                  </div>

                  {poetrySubgroups.map((subgroup) => (
                    <section key={subgroup.key} className="unit-selector__group">
                      <div className="unit-selector__group-head">
                        <Typography.Title level={5} className="unit-selector__group-title">
                          {subgroup.title}
                        </Typography.Title>
                        <span className="unit-selector__group-count">{subgroup.units.length} יצירות</span>
                      </div>
                      <div className="unit-selector__grid">
                        {subgroup.units.map((unit) => renderUnitCard(unit))}
                      </div>
                    </section>
                  ))}
                </section>
              );
            }

            return (
              <section
                key={group.title}
                className={`unit-selector__group${group.className ? ` ${group.className}` : ""}`}
              >
                <div className="unit-selector__group-head">
                  <Typography.Title level={5} className="unit-selector__group-title">
                    {group.title}
                  </Typography.Title>
                  <span className="unit-selector__group-count">{group.units.length} יחידות</span>
                </div>

                <div className="unit-selector__grid">{group.units.map((unit) => renderUnitCard(unit))}</div>
              </section>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
