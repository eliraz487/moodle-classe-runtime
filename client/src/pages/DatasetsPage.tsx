import { AppstoreOutlined, DatabaseOutlined, ReloadOutlined } from "@ant-design/icons";
import { useMemo, useState } from "react";
import { Alert, Button, Card, Empty, Input, Space, Spin, Tag, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import { PageLayout } from "../components/layout/PageLayout";
import {
  useDatasetsQuery,
} from "../hooks/data/useDatasets";
import type { DatasetSummary } from "../types/domain";

function getMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "שגיאה לא ידועה";
}

function getStatusLabel(status: DatasetSummary["status"]): string {
  switch (status) {
    case "queued":
      return "ממתין";
    case "processing":
      return "בתהליך";
    case "ready":
      return "מוכן";
    case "failed":
      return "נכשל";
    default:
      return status;
  }
}

function getStatusColor(status: DatasetSummary["status"]): string {
  switch (status) {
    case "queued":
    case "processing":
      return "gold";
    case "ready":
      return "green";
    case "failed":
      return "red";
    default:
      return "default";
  }
}

function formatDatasetCount(count: number | null): string {
  return typeof count === "number" ? String(count) : "—";
}

function getDatasetOpenPath(datasetId: string): string {
  return `/datasets/${datasetId}/units`;
}

export function DatasetsPage() {
  const navigate = useNavigate();
  const datasetsQuery = useDatasetsQuery();
  const datasets = useMemo(() => datasetsQuery.data ?? [], [datasetsQuery.data]);
  const [searchQuery, setSearchQuery] = useState("");
  const errorMessage = datasetsQuery.isError ? getMessage(datasetsQuery.error) : "";
  const filteredDatasets = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (!normalizedQuery) {
      return datasets;
    }

    return datasets.filter((dataset) => {
      return (
        dataset.originalFileName.toLowerCase().includes(normalizedQuery) ||
        dataset.id.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [datasets, searchQuery]);
  const readyCount = datasets.filter((dataset) => dataset.status === "ready").length;
  const libraryDatasets = datasets.filter((dataset) => dataset.id.startsWith("classe-library-"));
  const liveDataset = datasets.find((dataset) => dataset.id === "classe-live");
  const safrutDataset =
    datasets.find((dataset) => dataset.id === "classe-library-3") ??
    datasets.find((dataset) => dataset.originalFileName.includes("ספרות"));
  const totalUnitCount = datasets.reduce((total, dataset) => total + (dataset.unitCount ?? 0), 0);

  return (
    <PageLayout
      title="קונסולת נתוני Classe"
      subtitle="כניסה ליחידות live ולספריות Classe, כולל ספרות תשפ״א, לפני בחירת שיעורים ומשימות לאוטומציית Moodle."
      breadcrumbs={[{ label: "מקורות Classe" }]}
      actions={
        <Button
          icon={<ReloadOutlined />}
          onClick={() => void datasetsQuery.refetch()}
          loading={datasetsQuery.isFetching}
        >
          רענון
        </Button>
      }
    >
      {errorMessage ? <Alert type="error" showIcon title={errorMessage} /> : null}

      <section className="datasets-hero datasets-hero--classe panel">
        <div className="datasets-hero__copy">
          <Typography.Text className="datasets-hero__eyebrow">
            Classe Live / Libraries
          </Typography.Text>
          <Typography.Title level={4} className="datasets-hero__title">
            בחירה בין מאגר live לבין ספריות מוכנות
          </Typography.Title>
          <Typography.Paragraph className="datasets-hero__text">
            תצוגה צפופה למקורות Classe, עם מעבר מהיר ליחידות, שיעורים ומשימות.
          </Typography.Paragraph>
          <div className="datasets-hero__source-strip">
            <span>
              <DatabaseOutlined />
              {liveDataset ? `${liveDataset.unitCount ?? "—"} יחידות live` : "live לא נטען"}
            </span>
            <span>
              <AppstoreOutlined />
              {`${libraryDatasets.length} ספריות`}
            </span>
            <span>
              <DatabaseOutlined />
              {safrutDataset ? `ספרות תשפ״א · ${safrutDataset.unitCount ?? "—"} יחידות` : "ספרות תשפ״א חסר"}
            </span>
          </div>
        </div>

        <div className="datasets-hero__tools">
          <Input.Search
            allowClear
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="חיפוש לפי שם קובץ או מזהה dataset"
            className="datasets-hero__search"
          />

          <div className="datasets-hero__create">
            <Typography.Text className="datasets-hero__create-title">
              מקורות Classe בלבד
            </Typography.Text>
            <Typography.Paragraph className="datasets-hero__create-text">
              כאן עובדים מול API וספריות Classe בלבד, בלי מקורות חיצוניים של קבצים.
            </Typography.Paragraph>
          </div>

          <div className="datasets-hero__stats">
            <article className="datasets-hero__stat">
              <span className="datasets-hero__stat-label">מקורות</span>
              <strong className="datasets-hero__stat-value">{datasets.length}</strong>
            </article>
            <article className="datasets-hero__stat">
              <span className="datasets-hero__stat-label">יחידות</span>
              <strong className="datasets-hero__stat-value">{totalUnitCount}</strong>
            </article>
            <article className="datasets-hero__stat">
              <span className="datasets-hero__stat-label">ספריות</span>
              <strong className="datasets-hero__stat-value">{libraryDatasets.length}</strong>
            </article>
            <article className="datasets-hero__stat">
              <span className="datasets-hero__stat-label">מוכנים</span>
              <strong className="datasets-hero__stat-value">{readyCount}</strong>
            </article>
          </div>
        </div>
      </section>

      {datasetsQuery.isLoading ? (
        <div className="dataset-grid__loading">
          <Spin size="large" />
        </div>
      ) : null}

      {!datasetsQuery.isLoading && filteredDatasets.length === 0 ? (
        <Empty description="לא נמצאו datasets להצגה." />
      ) : null}

      <section className="dataset-grid dataset-grid--catalog">
        {filteredDatasets.map((dataset) => {
          const canOpen = dataset.status === "ready";
          const openPath = getDatasetOpenPath(dataset.id);
          const isLibrary = dataset.id.startsWith("classe-library-");
          const isSafrut = dataset.id === "classe-library-3" || dataset.originalFileName.includes("ספרות");
          const openLabel = isLibrary ? "פתיחת ספרייה" : "פתיחת יחידות";

          return (
            <Card key={dataset.id} className="dataset-card dataset-card--classe" hoverable>
              <div className="dataset-card__head">
                <div className="dataset-card__title-wrap">
                  <span className="dataset-card__id">dataset {dataset.id}</span>
                  <Typography.Title level={5} className="dataset-card__title">
                    {dataset.originalFileName}
                  </Typography.Title>
                </div>
                <Space wrap>
                  {isSafrut ? <Tag color="cyan">ספרות תשפ״א</Tag> : null}
                  <Tag color={isLibrary ? "blue" : "green"}>{isLibrary ? "ספרייה" : "live"}</Tag>
                  <Tag color={getStatusColor(dataset.status)}>{getStatusLabel(dataset.status)}</Tag>
                </Space>
              </div>

              <div className="dataset-card__stats">
                <article className="dataset-card__stat">
                  <span>יחידות</span>
                  <strong>{formatDatasetCount(dataset.unitCount)}</strong>
                </article>
                <article className="dataset-card__stat">
                  <span>שיעורים</span>
                  <strong>{formatDatasetCount(dataset.lessonCount)}</strong>
                </article>
                <article className="dataset-card__stat">
                  <span>משימות</span>
                  <strong>{formatDatasetCount(dataset.taskCount)}</strong>
                </article>
              </div>

              <Typography.Paragraph className="dataset-card__meta">
                {isLibrary
                  ? "ספריית תוכן מוכנה לקריאה לפי יחידות ושיעורים."
                  : "מקור live מחשבון Classe הפעיל, מסונכרן מול השרת."}
              </Typography.Paragraph>

              <Space className="dataset-card__actions" wrap>
                <Button
                  className="button button--primary"
                  type="primary"
                  disabled={!canOpen}
                  onClick={() => navigate(openPath)}
                >
                  {openLabel}
                </Button>
              </Space>
            </Card>
          );
        })}
      </section>
    </PageLayout>
  );
}
