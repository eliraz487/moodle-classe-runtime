import { Button, Space, Switch, Tag, Typography, Upload } from "antd";
import type { UploadProps } from "antd";
import type { CsvSourceStats } from "../../types/domain";

type HeaderProps = {
  csvFileName: string;
  stats: CsvSourceStats | null;
  loading: boolean;
  onFileSelect: (file: File) => void;
  onClearSource: () => void;
  internalBaseUrl: string;
  debugMode: boolean;
  onDebugModeChange: (nextValue: boolean) => void;
};

export function Header(props: HeaderProps) {
  const hasSource = Boolean(props.csvFileName);

  const uploadProps: UploadProps = {
    accept: ".csv,text/csv",
    multiple: false,
    maxCount: 1,
    showUploadList: false,
    disabled: props.loading,
    beforeUpload: (file) => {
      props.onFileSelect(file as File);
      return Upload.LIST_IGNORE;
    },
  };

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <Typography.Paragraph className="app-header__eyebrow">
          אוטומציה CSV → XML מודול
        </Typography.Paragraph>
        <Typography.Title className="app-header__title" level={1}>
          חדר בקרה לתוכן לימודי
        </Typography.Title>
      </div>

      <div className="app-header__controls">
        <Space className="app-header__upload-row" wrap>
          <Upload {...uploadProps}>
            <Button loading={props.loading}>{props.loading ? "טוען CSV..." : "העלאת קובץ CSV"}</Button>
          </Upload>
          <Button onClick={props.onClearSource} disabled={!hasSource || props.loading}>
            ניקוי נתונים
          </Button>
        </Space>

        <Typography.Paragraph className="app-header__file-name">
          {hasSource ? `קובץ פעיל: ${props.csvFileName}` : "לא נטען קובץ CSV"}
        </Typography.Paragraph>

        {props.stats ? (
          <Space className="app-header__meta" wrap>
            <Tag>שורות: {props.stats.rowCount}</Tag>
            <Tag>יחידות: {props.stats.unitCount}</Tag>
            <Tag>שיעורים: {props.stats.lessonCount}</Tag>
            <Tag>משימות: {props.stats.taskCount}</Tag>
            <Tag>Parse Errors: {props.stats.parseErrorCount}</Tag>
          </Space>
        ) : null}

        <Space className="app-header__meta" wrap>
          <Typography.Text>
            שרת עיבוד: <bdi dir="ltr">{props.internalBaseUrl || "(אותו מקור)"}</bdi>
          </Typography.Text>
        </Space>

        <Space className="app-header__toggle" align="center">
          <Switch checked={props.debugMode} onChange={props.onDebugModeChange} size="small" />
          <Typography.Text>מצב דיבאג</Typography.Text>
        </Space>
      </div>
    </header>
  );
}
