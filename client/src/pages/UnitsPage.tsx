import { useCallback, useMemo } from "react";
import { Alert, Button } from "antd";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  getImportStatusPollingInterval,
  useDatasetStatusQuery,
  useUnitsQuery,
} from "../hooks/data/useDatasets";
import { PageLayout } from "../components/layout/PageLayout";
import { UnitSelector } from "../components/selection/UnitSelector";
import { normalizeNameQuery } from "../functions/listQuery";
import {
  DEFAULT_UNIT_SORT,
  normalizeUnitSortOption,
  sortUnits,
  type UnitSortOption,
} from "../functions/unitListSortAndFilter";

function getMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "שגיאה לא ידועה";
}

export function UnitsPage() {
  const navigate = useNavigate();
  const params = useParams<{ datasetId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const datasetId = params.datasetId ?? "";

  const searchQuery = normalizeNameQuery(searchParams.get("q"));
  const sortOption = normalizeUnitSortOption(searchParams.get("sort"));

  const datasetStatusQuery = useDatasetStatusQuery(datasetId, {
    enabled: Boolean(datasetId),
    refetchInterval: getImportStatusPollingInterval,
  });

  const isDatasetReady = datasetStatusQuery.data?.status === "ready";

  const unitsQuery = useUnitsQuery(datasetId, searchQuery, {
    enabled: Boolean(datasetId) && isDatasetReady,
    refetchInterval: false,
  });

  const updateListParams = useCallback(
    (updates: { q?: string; sort?: UnitSortOption }) => {
      const nextSearchParams = new URLSearchParams(searchParams);

      const nextQuery = normalizeNameQuery(updates.q ?? searchQuery);
      if (nextQuery) {
        nextSearchParams.set("q", nextQuery);
      } else {
        nextSearchParams.delete("q");
      }

      const nextSort = updates.sort ?? sortOption;
      if (nextSort === DEFAULT_UNIT_SORT) {
        nextSearchParams.delete("sort");
      } else {
        nextSearchParams.set("sort", nextSort);
      }

      setSearchParams(nextSearchParams, { replace: true });
    },
    [searchParams, searchQuery, setSearchParams, sortOption],
  );

  const displayedUnits = useMemo(() => {
    return sortUnits(unitsQuery.data ?? [], sortOption);
  }, [sortOption, unitsQuery.data]);

  const errorMessage =
    (datasetStatusQuery.isError ? getMessage(datasetStatusQuery.error) : "") ||
    (unitsQuery.isError ? getMessage(unitsQuery.error) : "");

  if (!datasetId) {
    return (
      <PageLayout title="בחירת יחידה" breadcrumbs={[{ label: "Datasets", to: "/datasets" }, { label: "יחידות" }]}>
        <Alert type="error" showIcon title="datasetId חסר בנתיב" />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      title="יחידות Classe"
      subtitle={datasetStatusQuery.data?.originalFileName ?? "בחירת יחידה מתוך מקור Classe פעיל"}
      breadcrumbs={[{ label: "מקורות Classe", to: "/datasets" }, { label: "יחידות" }]}
      actions={<Button onClick={() => navigate("/datasets")}>חזרה למקורות</Button>}
    >
      {errorMessage ? <Alert type="error" showIcon title={errorMessage} /> : null}

      {datasetStatusQuery.data && datasetStatusQuery.data.status !== "ready" ? (
        <Alert
          type="info"
          showIcon
          title={`סטטוס dataset: ${datasetStatusQuery.data.status}${
            datasetStatusQuery.data.latestJob
              ? ` · התקדמות: ${datasetStatusQuery.data.latestJob.progressPercent}%`
              : ""
          }`}
        />
      ) : null}

      <UnitSelector
        units={displayedUnits}
        selectedUnitId=""
        loading={datasetStatusQuery.isLoading || (isDatasetReady && unitsQuery.isLoading)}
        searchQuery={searchQuery}
        sortOption={sortOption}
        onSearchQueryChange={(nextQuery) => updateListParams({ q: nextQuery })}
        onSortOptionChange={(nextSort) => updateListParams({ sort: nextSort })}
        onSelectUnit={(unitId) => navigate(`/datasets/${datasetId}/units/${unitId}/lessons`)}
      />
    </PageLayout>
  );
}
