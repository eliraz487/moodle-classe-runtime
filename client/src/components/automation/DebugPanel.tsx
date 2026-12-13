import { Collapse, Empty, Input, List, Tag, Typography } from "antd";
import type { CollapseProps } from "antd";
import type { CsvParseError, RenderPayload, TaskPayloadResponse } from "../../types/domain";

type ParsedLessonSourceState = NonNullable<TaskPayloadResponse["parsedLessonSource"]>;

type DebugPanelProps = {
  enabled: boolean;
  payloads: RenderPayload[];
  parsedLessonSource: ParsedLessonSourceState | null;
  logs: string[];
  rejectedTasks: Array<{ taskId: string; reason: string }>;
  parseErrors: CsvParseError[];
};

function renderRejectedTasks(items: Array<{ taskId: string; reason: string }>) {
  if (items.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="אין משימות שנדחו" />;
  }

  return (
    <List
      size="small"
      dataSource={items}
      renderItem={(item) => (
        <List.Item>
          <Typography.Text code>{item.taskId}</Typography.Text>
          <Typography.Text>{item.reason}</Typography.Text>
        </List.Item>
      )}
    />
  );
}

function renderParseErrors(items: CsvParseError[]) {
  if (items.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="אין שגיאות parse" />;
  }

  return (
    <List
      size="small"
      dataSource={items}
      renderItem={(entry, index) => {
        const rowText = entry.row === null ? "N/A" : String(entry.row + 2);
        const key = `${entry.type}:${entry.code}:${entry.message}:${rowText}:${index}`;

        return (
          <List.Item key={key}>
            <Typography.Text>שורה {rowText}</Typography.Text>
            <Tag>{entry.type}</Tag>
            <Tag>{entry.code}</Tag>
            <Typography.Text>{entry.message}</Typography.Text>
          </List.Item>
        );
      }}
    />
  );
}

function renderSourceDiagnostics(source: ParsedLessonSourceState) {
  const { diagnostics } = source;

  return (
    <div>
      <Typography.Paragraph>
        {`שיעור: ${source.lessonName} | נבחרו ${source.selectedQuestionCount}/${source.questionCount} שאלות | ציון ${diagnostics.score} | חומרה ${diagnostics.overallSeverity} | המלצה ${diagnostics.recommendation}`}
      </Typography.Paragraph>
      <Typography.Paragraph>
        {`עמודים ${diagnostics.stats.totalPages} | שאלות ${diagnostics.stats.totalQuestions} | חסרי מטא־דאטה ${diagnostics.stats.missingMetaFields} | חריגות ${diagnostics.issues.length}`}
      </Typography.Paragraph>
      {diagnostics.issues.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="לא נמצאו חריגות בניתוח המקור" />
      ) : (
        <List
          size="small"
          dataSource={diagnostics.issues}
          renderItem={(issue, index) => (
            <List.Item
              key={`${issue.code}:${issue.pageNumber ?? "-"}:${issue.questionNumber ?? "-"}:${index}`}
            >
              <Tag
                color={
                  issue.severity === "high"
                    ? "red"
                    : issue.severity === "medium"
                      ? "orange"
                      : "blue"
                }
              >
                {issue.severity}
              </Tag>
              <Typography.Text code>{issue.code}</Typography.Text>
              <Typography.Text>{issue.message}</Typography.Text>
              {typeof issue.pageNumber === "number" ? <Tag>עמוד {issue.pageNumber}</Tag> : null}
              {typeof issue.questionNumber === "number" ? (
                <Tag>שאלה {issue.questionNumber}</Tag>
              ) : null}
            </List.Item>
          )}
        />
      )}
    </div>
  );
}

export function DebugPanel(props: DebugPanelProps) {
  if (!props.enabled) {
    return null;
  }

  const payloadText = JSON.stringify(props.payloads, null, 2);
  const logsText = props.logs.join("\n");

  const panels: CollapseProps["items"] = [
    {
      key: "rejected",
      label: `משימות שנדחו (${props.rejectedTasks.length})`,
      children: renderRejectedTasks(props.rejectedTasks),
    },
    ...(props.parsedLessonSource
      ? [
          {
            key: "source-diagnostics",
            label: `אבחון מקור (${props.parsedLessonSource.selectedQuestionCount}/${props.parsedLessonSource.questionCount})`,
            children: renderSourceDiagnostics(props.parsedLessonSource),
          },
        ]
      : []),
    {
      key: "payload",
      label: "קלט גולמי",
      children: (
        <Input.TextArea
          className="debug-panel__code"
          value={payloadText}
          readOnly
          autoSize={{ minRows: 8, maxRows: 18 }}
        />
      ),
    },
    {
      key: "logs",
      label: `לוגים טכניים (${props.logs.length})`,
      children: (
        <Input.TextArea
          className="debug-panel__code"
          value={logsText}
          readOnly
          autoSize={{ minRows: 6, maxRows: 14 }}
        />
      ),
    },
    {
      key: "parse",
      label: `שגיאות Parse של CSV (${props.parseErrors.length})`,
      children: renderParseErrors(props.parseErrors),
    },
  ];

  return (
    <section className="debug-panel panel">
      <div className="panel__head">
        <Typography.Title level={4} className="panel__title">
          מצב דיבאג
        </Typography.Title>
      </div>

      <Collapse className="debug-panel__collapse" items={panels} defaultActiveKey={["rejected"]} />
    </section>
  );
}
