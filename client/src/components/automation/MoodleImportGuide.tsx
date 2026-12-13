import { Alert, App as AntApp, Button, Card, Empty, Input, Space, Tag, Typography } from "antd";
import {
  Archive,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileCode2,
  FileText,
  Layers3,
  Link2,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  Route,
  UploadCloud,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { SplitScreenPage } from "../../types/domain";
import type { ModuleEditableQuestion } from "../../types/moduleEditor";
import {
  getAutomationPageLabel,
  parseQuestionPlacement,
} from "../../functions/automationPageMapping";
import { renderApi } from "../../functions/api/internalClients";
import {
  buildSafrut5781WorksheetContentSyncOptions,
  buildContentPageHtml,
  extractModuleQuestionPageNumbers,
  buildMergedPageContentHtml,
  buildWorksheetContentSyncPages,
  hasModuleQuestions,
  type WorksheetContentSyncOptions,
  type WorksheetContentSyncPage,
} from "../../functions/moodleWorksheetAutomation";
import { buildSplitScreenXml } from "../../functions/splitXml";
import {
  useBuildTemplateMbzMutation,
  useSyncMoodleQuestionsMutation,
} from "../../hooks/data/useRender";

type MoodleImportGuideProps = {
  category: string;
  datasetId?: string | null;
  isPreparingSource?: boolean;
  moduleXml: string;
  onPrepareForSync?: () => Promise<{
    moduleXml: string;
    splitPages: SplitScreenPage[];
  } | null>;
  splitPages: SplitScreenPage[];
  questions: ModuleEditableQuestion[];
  onDownloadModuleXml: () => void;
  worksheetExaminerInstructions?: {
    cluster?: string | null;
    lessonType?: string | null;
    numbering?: string | null;
    pair?: string | null;
    unitName?: string | null;
    workTitle?: string | null;
  };
};

type OrderedQuestion = {
  globalOrder: number;
  pageNumber: number | null;
  questionNumber: number | null;
  questionType: string;
  questionName: string;
};

type GuidePayload = {
  generatedAt: string;
  category: string;
  questionCount: number;
  contentPageCount: number;
  questions: OrderedQuestion[];
  contentPages: Array<{
    pageNumber: number;
    sourceSlide: number;
    sourcePayloadIndex: number;
    html: string;
  }>;
};

type WorksheetAutomationSummary = {
  copiedTemplateFieldCount?: number | null;
  createdPageName?: string;
  createdPageUrl?: string;
  createdWorksheetName?: string;
  createdWorksheetSettingsUrl?: string;
  createdWorksheetUrl?: string;
  mode: "page" | "worksheet";
  createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }>;
  createdExternalActivities?: Array<{
    activityKind: string;
    activityName: string;
    activityType: "forum" | "stickynotes" | "wordcloud";
    created: boolean;
    sourceItemId: string;
    viewUrl: string;
  }>;
  deletedContentCount: number;
  deletedQuestionCount: number;
  finalContentCount: number;
  finalQuestionCount: number;
  missingQuestionCount: number;
  pageSettingsUrl?: string;
  syncedQuestionCount: number;
  updatedPageContent?: boolean;
  updatedExaminerInstructions: boolean;
  pageCreatedFromTemplate?: boolean;
  worksheetCreatedFromTemplate?: boolean;
};

function buildGuidePayload(
  category: string,
  orderedQuestions: OrderedQuestion[],
  pages: SplitScreenPage[],
): GuidePayload {
  return {
    generatedAt: new Date().toISOString(),
    category,
    questionCount: orderedQuestions.length,
    contentPageCount: pages.length,
    questions: orderedQuestions,
    contentPages: pages.map((page) => ({
      pageNumber: page.pageNumber,
      sourceSlide: page.sourceSlide,
      sourcePayloadIndex: page.sourcePayloadIndex,
      html: buildContentPageHtml(page),
    })),
  };
}

function downloadJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  downloadBlob(filename, blob);
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.click();

  URL.revokeObjectURL(url);
}

function GuideMetric(props: {
  icon: ReactNode;
  label: string;
  value: string;
  tone?: "blue" | "purple" | "green" | "gold";
}) {
  return (
    <div className={`moodle-guide__metric moodle-guide__metric--${props.tone ?? "blue"}`}>
      <span className="moodle-guide__metric-icon">{props.icon}</span>
      <div>
        <strong>{props.value}</strong>
        <span>{props.label}</span>
      </div>
    </div>
  );
}

function ReadinessItem(props: { label: string; ready: boolean; value: string }) {
  return (
    <div className={`moodle-guide__readiness-item${props.ready ? " moodle-guide__readiness-item--ready" : ""}`}>
      <CheckCircle2 size={16} />
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  );
}

export function MoodleImportGuide(props: MoodleImportGuideProps) {
  const { message } = AntApp.useApp();
  const templateInputRef = useRef<HTMLInputElement | null>(null);
  const [worksheetUrl, setWorksheetUrl] = useState("");
  const [worksheetAutomationError, setWorksheetAutomationError] = useState<string | null>(null);
  const [worksheetAutomationStatus, setWorksheetAutomationStatus] = useState<string | null>(null);
  const [worksheetAutomationSummary, setWorksheetAutomationSummary] =
    useState<WorksheetAutomationSummary | null>(null);
  const [isWorksheetAutomationRunning, setIsWorksheetAutomationRunning] = useState(false);
  const buildTemplateMbzMutation = useBuildTemplateMbzMutation();
  const syncMoodleQuestionsMutation = useSyncMoodleQuestionsMutation();
  const isSafrut5781Mode = props.datasetId === "classe-library-3";

  const buildContentSyncOptions = useCallback((
    allowedPageNumbers: Iterable<number> | null,
  ): WorksheetContentSyncOptions => {
    const baseOptions: WorksheetContentSyncOptions = {
      allowedPageNumbers,
      lessonNumber: props.worksheetExaminerInstructions?.numbering,
      lessonTitle: props.worksheetExaminerInstructions?.workTitle,
    };

    return isSafrut5781Mode
      ? buildSafrut5781WorksheetContentSyncOptions(baseOptions)
      : baseOptions;
  }, [
    isSafrut5781Mode,
    props.worksheetExaminerInstructions?.numbering,
    props.worksheetExaminerInstructions?.workTitle,
  ]);

  const copyToClipboard = async (value: string, successMessage: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      message.success(successMessage);
    } catch {
      message.error("העתקה ללוח נכשלה.");
    }
  };

  const orderedPages = useMemo(
    () => [...props.splitPages].sort((left, right) => left.pageNumber - right.pageNumber),
    [props.splitPages],
  );
  const orderedQuestions = useMemo<OrderedQuestion[]>(
    () =>
      props.questions.map((question, index) => {
        const placement = parseQuestionPlacement(question.questionName);
        return {
          globalOrder: index + 1,
          pageNumber: placement.pageNumber,
          questionNumber: placement.questionNumber,
          questionType: question.questionType,
          questionName: question.questionName,
        };
      }),
    [props.questions],
  );
  const worksheetContentPages = useMemo(
    () =>
      buildWorksheetContentSyncPages(
        orderedPages,
        buildContentSyncOptions(
          orderedQuestions
            .map((question) => question.pageNumber)
            .filter((pageNumber): pageNumber is number => pageNumber !== null),
        ),
      ),
    [
      buildContentSyncOptions,
      orderedPages,
      orderedQuestions,
    ],
  );

  const guidePayload = useMemo(
    () => buildGuidePayload(props.category, orderedQuestions, orderedPages),
    [orderedPages, orderedQuestions, props.category],
  );
  const splitXml = useMemo(() => buildSplitScreenXml(orderedPages), [orderedPages]);
  const canBuildTemplateMbz = Boolean(props.moduleXml.trim() || orderedPages.length > 0);
  const hasQuestionsInModuleXml = hasModuleQuestions(props.moduleXml);
  const canSyncQuestions = Boolean(
    hasQuestionsInModuleXml &&
      worksheetUrl.trim() &&
      !props.isPreparingSource,
  );
  const canAutomateWorksheet = Boolean(
    worksheetUrl.trim()
      && (hasQuestionsInModuleXml || worksheetContentPages.length > 0)
      && !props.isPreparingSource
  );
  const isQuestionlessAutomation = !hasQuestionsInModuleXml && worksheetContentPages.length > 0;
  const hasModuleXml = props.moduleXml.trim().length > 0;
  const hasContentPages = worksheetContentPages.length > 0;
  const hasWorksheetTarget = worksheetUrl.trim().length > 0;
  const recommendedActionLabel = isQuestionlessAutomation ? "עדכן תוכן דף" : "נקה וסנכרן עכשיו";
  const recommendedModeLabel = isQuestionlessAutomation ? "דף תוכן בלבד" : "דף עבודה מלא";
  const recommendedModeDescription = isQuestionlessAutomation
    ? "מתאים לשיעור בלי שאלות: כל עמודי התוכן ימוזגו לעמוד Moodle אחד."
    : "המסלול המומלץ: איפוס דף העבודה, יצירת עמודי תוכן ושיוך השאלות באותו ריצה.";
  const targetUrlPlaceholder = isQuestionlessAutomation
    ? "https://.../course/modedit.php?update=12345&return=1 או https://.../course/modedit.php?add=page..."
    : "https://.../mod/moeworksheets/view.php?id=12345 או https://.../course/modedit.php?add=moeworksheets...";
  const downloadGuideJson = () => {
    const stamp = new Date().toISOString().replaceAll(":", "-");
    downloadJson(`moodle-import-guide-${stamp}.json`, guidePayload);
  };

  const prepareSyncArtifacts = async (): Promise<{
    moduleXml: string;
    worksheetContentPages: WorksheetContentSyncPage[];
  } | null> => {
    const prepared = await props.onPrepareForSync?.();
    if (!prepared) {
      return null;
    }

    return {
      moduleXml: prepared.moduleXml.trim(),
      worksheetContentPages: buildWorksheetContentSyncPages(
        prepared.splitPages,
        buildContentSyncOptions(extractModuleQuestionPageNumbers(prepared.moduleXml)),
      ),
    };
  };

  const runWorksheetAutomation = async (): Promise<void> => {
    const normalizedWorksheetUrl = worksheetUrl.trim();
    if (!normalizedWorksheetUrl) {
      message.error("יש להזין קישור לדף העבודה.");
      return;
    }

    if (!props.moduleXml.trim() && worksheetContentPages.length === 0) {
      message.error("אין כרגע שאלות או עמודי תוכן לסנכרון.");
      return;
    }

    setWorksheetAutomationError(null);
    setWorksheetAutomationSummary(null);
    setIsWorksheetAutomationRunning(true);

    try {
      let moduleXmlForSync = props.moduleXml.trim();
      let worksheetContentPagesForSync = worksheetContentPages;

      if (props.onPrepareForSync) {
        setWorksheetAutomationStatus("מרענן את ה-XML והעמודים מהמקור לפני הסנכרון...");
        const prepared = await prepareSyncArtifacts();
        if (!prepared) {
          setWorksheetAutomationStatus(null);
          return;
        }

        moduleXmlForSync = prepared.moduleXml;
        worksheetContentPagesForSync = prepared.worksheetContentPages;
      }

      if (!moduleXmlForSync && worksheetContentPagesForSync.length === 0) {
        setWorksheetAutomationStatus(null);
        message.error("אין כרגע שאלות או עמודי תוכן לסנכרון.");
        return;
      }

      if (!hasModuleQuestions(moduleXmlForSync)) {
        const mergedPageContentHtml = buildMergedPageContentHtml(worksheetContentPagesForSync);
        if (!mergedPageContentHtml) {
          setWorksheetAutomationStatus(null);
          message.error("אין כרגע תוכן לעדכון הדף.");
          return;
        }

        setWorksheetAutomationStatus("מעדכן את תוכן הדף מתוך כל עמודי האוטומציה...");
        const pageUpdateResult = await renderApi.updateMoodlePageContent({
          pageUrl: normalizedWorksheetUrl,
          pageContentHtml: mergedPageContentHtml,
          pageAutomationMeta: props.worksheetExaminerInstructions,
        });

        setWorksheetAutomationSummary({
          mode: "page",
          copiedTemplateFieldCount: pageUpdateResult.templateCopiedFieldCount,
          createdPageName: pageUpdateResult.createdPageName ?? undefined,
          createdPageUrl: pageUpdateResult.createdPageUrl ?? undefined,
          deletedQuestionCount: 0,
          deletedContentCount: 0,
          createdContentPages: [],
          createdExternalActivities: [],
          finalContentCount: 1,
          finalQuestionCount: 0,
          missingQuestionCount: 0,
          syncedQuestionCount: 0,
          pageCreatedFromTemplate: pageUpdateResult.pageCreatedFromTemplate,
          updatedExaminerInstructions: false,
          updatedPageContent: pageUpdateResult.updatedPageContent,
          pageSettingsUrl: pageUpdateResult.pageSettingsUrl,
        });
        setWorksheetAutomationStatus(null);
        message.success("תוכן הדף עודכן בהצלחה מהאוטומציה.");
        return;
      }

      setWorksheetAutomationStatus("מאפס את דף העבודה ומסנכרן את העמודים והשאלות...");
      const syncResult = await renderApi.syncMoodleWorksheet({
        worksheetUrl: normalizedWorksheetUrl,
        moduleXml: moduleXmlForSync || undefined,
        contentPages: worksheetContentPagesForSync,
        respectPageNumbers: true,
        worksheetExaminerInstructions: props.worksheetExaminerInstructions,
      });

      const summary: WorksheetAutomationSummary = {
        copiedTemplateFieldCount: syncResult.templateCopiedFieldCount,
        createdWorksheetName: syncResult.worksheetCreatedName ?? undefined,
        createdWorksheetSettingsUrl: syncResult.worksheetCreatedFromTemplate
          ? syncResult.worksheetSettingsUrl
          : undefined,
        createdWorksheetUrl: syncResult.worksheetCreatedUrl ?? undefined,
        mode: "worksheet",
        deletedQuestionCount: syncResult.deletedQuestionCount,
        deletedContentCount: syncResult.deletedContentCount,
        createdContentPages: syncResult.createdContentPages,
        createdExternalActivities: syncResult.createdExternalActivities,
        finalContentCount: syncResult.finalContentCount,
        finalQuestionCount: syncResult.finalQuestionCount,
        syncedQuestionCount: syncResult.syncedQuestionCount,
        missingQuestionCount: syncResult.missingQuestionCount,
        updatedExaminerInstructions: syncResult.updatedExaminerInstructions,
        worksheetCreatedFromTemplate: syncResult.worksheetCreatedFromTemplate,
        pageSettingsUrl: syncResult.worksheetSettingsUrl,
      };

      setWorksheetAutomationSummary(summary);
      setWorksheetAutomationStatus(null);
      message.success("דף העבודה אופס וסונכרן מחדש מהאוטומציה.");

      if (summary.missingQuestionCount > 0) {
        message.warning(`לא הותאמו ${summary.missingQuestionCount} שאלות מתוך ה-XML.`);
      }
    } catch (error: unknown) {
      const nextError =
        error instanceof Error ? error.message : "הסנכרון המלא לדף העבודה נכשל.";
      setWorksheetAutomationError(nextError);
      setWorksheetAutomationStatus(null);
      message.error(nextError);
    } finally {
      setIsWorksheetAutomationRunning(false);
    }
  };

  if (!props.moduleXml.trim() && orderedPages.length === 0 && orderedQuestions.length === 0) {
    return (
      <section className="moodle-guide panel">
        <Empty
          className="moodle-guide__empty"
          description="אין נתונים זמינים. הפעל אוטומציה כדי לבנות הנחיות ייבוא."
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      </section>
    );
  }

  return (
    <section className="moodle-guide panel">
      <input
        ref={templateInputRef}
        type="file"
        accept=".mbz,.tgz,.tar.gz"
        hidden
        onChange={(event) => {
          const selectedFile = event.target.files?.[0];
          event.target.value = "";

          if (!selectedFile) {
            return;
          }

          if (!canBuildTemplateMbz) {
            message.error("אין עדיין שאלות או עמודים לאריזה.");
            return;
          }

          void buildTemplateMbzMutation
            .mutateAsync({
              template: selectedFile,
              moduleXml: props.moduleXml,
              splitXml,
              title: props.category ? `${props.category} - Questions and Pages` : undefined,
              category: props.category,
            })
              .then((result) => {
                downloadBlob(result.fileName, result.blob);
                if (result.mode === "quiz") {
                  message.success("נבנה קובץ MBZ חדש מוכן להורדה.");
                } else if (result.mode === "moeworksheets") {
                  message.success("נבנה MBZ חדש עם שאלות ועמודים משובצים בתוך דף העבודה.");
                } else {
                  message.success("נבנה MBZ ארוז עם קבצי השאלות והעמודים.");
                }

              result.warnings.forEach((warning) => {
                message.warning(warning);
              });
            })
            .catch((error: unknown) => {
              message.error(
                error instanceof Error ? error.message : "בניית קובץ השחזור נכשלה.",
              );
            });
        }}
      />

      <div className="moodle-guide__hero">
        <div className="moodle-guide__hero-copy">
          <span>מדריך ייבוא Moodle</span>
          <h2>העברה מסודרת מהאוטומציה לדף העבודה</h2>
          <p>
            קודם מסנכרנים את דף העבודה בלחיצה אחת. אם צריך בקרה ידנית, אפשר להוריד
            XML, להעתיק HTML לעמודי תוכן, או לארוז קובץ MBZ מתבנית.
          </p>
        </div>
        <div className="moodle-guide__metrics" aria-label="מצב קבצי הייבוא">
          <GuideMetric
            icon={<FileCode2 size={18} />}
            label="שאלות מוכנות"
            value={String(orderedQuestions.length)}
            tone="blue"
          />
          <GuideMetric
            icon={<Layers3 size={18} />}
            label="עמודי תוכן"
            value={String(worksheetContentPages.length)}
            tone="purple"
          />
          <GuideMetric
            icon={<Route size={18} />}
            label="מסלול מומלץ"
            value={recommendedModeLabel}
            tone={isQuestionlessAutomation ? "gold" : "green"}
          />
        </div>
      </div>

      <Card className="moodle-guide__step" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">1</span>
          <FileCode2 size={18} />
          <Typography.Title level={5}>מאגר שאלות</Typography.Title>
        </div>
        <Typography.Paragraph>
          ייבא את קובץ ה-XML שנוצר באוטומציה לתוך מאגר השאלות.
        </Typography.Paragraph>
        <Space wrap>
          <Button
            type="primary"
            icon={<Download size={16} />}
            onClick={props.onDownloadModuleXml}
            disabled={!props.moduleXml.trim()}
          >
            הורד Module XML
          </Button>
          <Button
            icon={<ClipboardCopy size={16} />}
            onClick={() => void copyToClipboard(props.moduleXml, "XML השאלות הועתק ללוח.")}
            disabled={!props.moduleXml.trim()}
          >
            העתק XML
          </Button>
        </Space>
      </Card>

      <Card className="moodle-guide__step" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">2</span>
          <Layers3 size={18} />
          <Typography.Title level={5}>עמודי תוכן</Typography.Title>
        </div>
        <Typography.Paragraph>
          צור עמוד תוכן לכל עמוד אוטומציה, והדבק את ה-HTML של אותו עמוד בתוך Embed HTML.
        </Typography.Paragraph>

        <div className="moodle-guide__pages">
          {orderedPages.map((page) => {
            const pageHtml = buildContentPageHtml(page);
            return (
              <article key={`${page.pageNumber}:${page.sourceSlide}`} className="moodle-guide__page">
                <Space className="moodle-guide__page-head" wrap>
                  <Typography.Text strong>{`עמוד ${page.pageNumber}`}</Typography.Text>
                  <Tag>{`שקופית ${page.sourceSlide}`}</Tag>
                  <Tag>{`מקור#${page.sourcePayloadIndex}`}</Tag>
                  <Tag color="geekblue">{`${page.items.length} פריטים`}</Tag>
                </Space>

                <Space wrap>
                  <Button
                    icon={<ClipboardCopy size={16} />}
                    onClick={() =>
                      void copyToClipboard(pageHtml, `HTML של עמוד ${page.pageNumber} הועתק.`)
                    }
                    disabled={!pageHtml}
                  >
                    העתק HTML עמוד
                  </Button>
                </Space>
              </article>
            );
          })}
        </div>
      </Card>

      <Card className="moodle-guide__step" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">3</span>
          <ListChecks size={18} />
          <Typography.Title level={5}>סדר שאלות ושיוך לעמודים</Typography.Title>
        </div>
        <Typography.Paragraph>
          סדר את השאלות לפי הסדר הבא, ואז שיוך כל שאלה לעמוד התוכן המתאים.
        </Typography.Paragraph>

        <div className="moodle-guide__questions">
          {orderedQuestions.length > 0 ? (
            orderedQuestions.map((question) => (
              <article
                key={`${question.globalOrder}:${question.questionName}`}
                className="moodle-guide__question"
              >
                <Space wrap>
                  <Tag color="blue">{`סדר ${question.globalOrder}`}</Tag>
                  <Tag>{question.questionType}</Tag>
                  <Tag color="purple">
                    {getAutomationPageLabel(question.pageNumber)}
                  </Tag>
                  <Tag color="magenta">
                    {question.questionNumber
                      ? `שאלה ${question.questionNumber} בעמוד`
                      : "ללא מספור עמודי"}
                  </Tag>
                </Space>
                <Typography.Text className="moodle-guide__question-name">
                  {question.questionName || `Question ${question.globalOrder}`}
                </Typography.Text>
              </article>
            ))
          ) : (
            <div className="moodle-guide__inline-empty">אין שאלות במודול הנוכחי.</div>
          )}
        </div>
      </Card>

      <Card className="moodle-guide__step moodle-guide__step--primary" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">מומלץ</span>
          <RefreshCw size={18} />
          <Typography.Title level={5}>
            {isQuestionlessAutomation ? "עדכון דף תוכן מוכן" : "סנכרון מלא לדף העבודה"}
          </Typography.Title>
        </div>
        <div className="moodle-guide__readiness">
          <ReadinessItem
            label="Module XML"
            ready={hasModuleXml}
            value={hasModuleXml ? "מוכן" : "חסר"}
          />
          <ReadinessItem
            label="עמודי תוכן"
            ready={hasContentPages}
            value={hasContentPages ? `${worksheetContentPages.length} עמודים` : "אין"}
          />
          <ReadinessItem
            label="קישור Moodle"
            ready={hasWorksheetTarget}
            value={hasWorksheetTarget ? "הוזן" : "נדרש"}
          />
        </div>
        <Typography.Paragraph>
          {recommendedModeDescription}
        </Typography.Paragraph>
        <Typography.Paragraph className="moodle-guide__fineprint">
          {isQuestionlessAutomation ? (
            <>
              כאשר אין בשיעור שאלות בכלל, אפשר להדביק קישור קיים של
              {" "}<code>course/modedit.php?update=...</code>
              {" "}או קישור יצירה חדש של <code>course/modedit.php?add=page...</code>.
              הכפתור הראשי ימזג את כל עמודי האוטומציה ל-HTML אחד, ואם זה קישור יצירה
              הוא ייצור קודם מדריך מורה חדש מתבנית ברירת המחדל ואז יעדכן לו שם ותוכן.
            </>
          ) : (
            <>
              אפשר להדביק קישור קיים ל-<code>view.php?id=...</code>, <code>edit.php?cmid=...</code>
              {" "}או <code>course/modedit.php?update=...</code>. לחלופין אפשר להדביק
              {" "}קישור יצירה חדש ל-<code>course/modedit.php?add=moeworksheets...</code>, והמערכת
              תשתמש אוטומטית בתבנית ברירת המחדל. רק שם דף העבודה והנחיה לבוחן יעודכנו.
            </>
          )}
        </Typography.Paragraph>
        <div className="moodle-guide__url-row">
          <div className="moodle-guide__url-field">
            <Link2 size={16} />
          <Input
            dir="ltr"
            placeholder={targetUrlPlaceholder}
            value={worksheetUrl}
            onChange={(event) => setWorksheetUrl(event.target.value)}
          />
          </div>
          <Button
            type="primary"
            icon={isWorksheetAutomationRunning ? <LoaderCircle size={16} /> : <RefreshCw size={16} />}
            loading={isWorksheetAutomationRunning}
            disabled={!canAutomateWorksheet}
            onClick={() => {
              void runWorksheetAutomation();
            }}
          >
            {recommendedActionLabel}
          </Button>
        </div>

        {worksheetAutomationStatus ? (
          <Alert
            showIcon
            type="info"
            message="הסנכרון רץ כעת"
            description={worksheetAutomationStatus}
          />
        ) : null}

        {worksheetAutomationError ? (
          <Alert
            showIcon
            type="error"
            message="הסנכרון המלא נכשל"
            description={worksheetAutomationError}
          />
        ) : null}

        {worksheetAutomationSummary ? (
          <Alert
            showIcon
            type="success"
            message={
              worksheetAutomationSummary.mode === "page"
                ? "תוכן הדף עודכן בהצלחה"
                : "דף העבודה סונכרן בהצלחה"
            }
            description={
              worksheetAutomationSummary.mode === "page" ? (
                <div className="moodle-guide__summary">
                  {worksheetAutomationSummary.pageCreatedFromTemplate ? (
                    <div className="moodle-guide__summary-row">
                      <strong>נוצר מדריך מורה חדש:</strong>
                      <span>כן</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.createdPageName ? (
                    <div className="moodle-guide__summary-row">
                      <strong>שם הדף:</strong>
                      <span>{worksheetAutomationSummary.createdPageName}</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.copiedTemplateFieldCount ? (
                    <div className="moodle-guide__summary-row">
                      <strong>שדות שהועתקו מהתבנית:</strong>
                      <span>{worksheetAutomationSummary.copiedTemplateFieldCount}</span>
                    </div>
                  ) : null}
                  <div className="moodle-guide__summary-row">
                    <strong>עודכן תוכן הדף:</strong>
                    <span>{worksheetAutomationSummary.updatedPageContent ? "כן" : "לא"}</span>
                  </div>
                  <div className="moodle-guide__summary-row">
                    <strong>עמודי אוטומציה שאוחדו:</strong>
                    <span>{worksheetContentPages.length}</span>
                  </div>
                  {worksheetAutomationSummary.createdPageUrl ? (
                    <div className="moodle-guide__summary-row">
                      <strong>כתובת הדף החדש:</strong>
                      <span dir="ltr">{worksheetAutomationSummary.createdPageUrl}</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.pageSettingsUrl ? (
                    <div className="moodle-guide__summary-row">
                      <strong>כתובת יעד:</strong>
                      <span dir="ltr">{worksheetAutomationSummary.pageSettingsUrl}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="moodle-guide__summary">
                  <div className="moodle-guide__summary-row">
                    <strong>נמחקו שאלות:</strong>
                    <span>{worksheetAutomationSummary.deletedQuestionCount}</span>
                  </div>
                  {worksheetAutomationSummary.worksheetCreatedFromTemplate ? (
                    <div className="moodle-guide__summary-row">
                      <strong>נוצר דף עבודה חדש:</strong>
                      <span>כן</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.createdWorksheetName ? (
                    <div className="moodle-guide__summary-row">
                      <strong>שם דף העבודה:</strong>
                      <span>{worksheetAutomationSummary.createdWorksheetName}</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.copiedTemplateFieldCount ? (
                    <div className="moodle-guide__summary-row">
                      <strong>שדות שהועתקו מהתבנית:</strong>
                      <span>{worksheetAutomationSummary.copiedTemplateFieldCount}</span>
                    </div>
                  ) : null}
                  <div className="moodle-guide__summary-row">
                    <strong>נמחקו דפי תוכן:</strong>
                    <span>{worksheetAutomationSummary.deletedContentCount}</span>
                  </div>
                  <div className="moodle-guide__summary-row">
                    <strong>נוצרו דפי תוכן:</strong>
                    <span>{worksheetAutomationSummary.createdContentPages.length}</span>
                  </div>
                  {worksheetAutomationSummary.createdExternalActivities?.length ? (
                    <div className="moodle-guide__summary-row">
                      <strong>נוצרו/חוברו פעילויות:</strong>
                      <span>{worksheetAutomationSummary.createdExternalActivities.length}</span>
                    </div>
                  ) : null}
                  <div className="moodle-guide__summary-row">
                    <strong>סונכרנו שאלות:</strong>
                    <span>{worksheetAutomationSummary.syncedQuestionCount}</span>
                  </div>
                  <div className="moodle-guide__summary-row">
                    <strong>סה&quot;כ שאלות בדף:</strong>
                    <span>{worksheetAutomationSummary.finalQuestionCount}</span>
                  </div>
                  <div className="moodle-guide__summary-row">
                    <strong>סה&quot;כ דפי תוכן בדף:</strong>
                    <span>{worksheetAutomationSummary.finalContentCount}</span>
                  </div>
                  {worksheetAutomationSummary.createdWorksheetUrl ? (
                    <div className="moodle-guide__summary-row">
                      <strong>כתובת דף העבודה החדש:</strong>
                      <span dir="ltr">{worksheetAutomationSummary.createdWorksheetUrl}</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.createdWorksheetSettingsUrl ? (
                    <div className="moodle-guide__summary-row">
                      <strong>כתובת הגדרות:</strong>
                      <span dir="ltr">{worksheetAutomationSummary.createdWorksheetSettingsUrl}</span>
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.createdContentPages.length > 0 ? (
                    <div className="moodle-guide__summary-pages">
                      {worksheetAutomationSummary.createdContentPages.map((contentPage) => (
                        <div
                          key={`${contentPage.pageNumber}:${contentPage.contentId}`}
                          className="moodle-guide__summary-row"
                        >
                          <strong>{`עמוד ${contentPage.pageNumber}`}</strong>
                          <span>{`${contentPage.contentName} (#${contentPage.contentId})`}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {worksheetAutomationSummary.createdExternalActivities?.length ? (
                    <div className="moodle-guide__summary-pages">
                      {worksheetAutomationSummary.createdExternalActivities.map((activity) => (
                        <div
                          key={`${activity.sourceItemId}:${activity.viewUrl}`}
                          className="moodle-guide__summary-row"
                        >
                          <strong>{activity.activityName}</strong>
                          <span dir="ltr">{activity.viewUrl}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            }
          />
        ) : null}

        <Space wrap>
          <Tag color="blue">{`${orderedQuestions.length} שאלות באוטומציה`}</Tag>
          <Tag color="purple">{`${worksheetContentPages.length} עמודי תוכן באוטומציה`}</Tag>
          <Tag color="gold">
            {isQuestionlessAutomation ? "מיזוג כל העמודים לתוכן דף אחד" : "איפוס מלא לפני סנכרון"}
          </Tag>
        </Space>
      </Card>

      <Card className="moodle-guide__step" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">חלופה</span>
          <FileText size={18} />
          <Typography.Title level={5}>סנכרון שאלות בלבד</Typography.Title>
        </div>
        <Typography.Paragraph>
          אם צריך, אפשר עדיין לסנכרן רק את השאלות בלי לגעת בדפי התוכן.
        </Typography.Paragraph>
        <div className="moodle-guide__url-row moodle-guide__url-row--secondary">
          <div className="moodle-guide__url-field">
            <Link2 size={16} />
          <Input
            dir="ltr"
            placeholder="https://.../mod/moeworksheets/view.php?id=12345"
            value={worksheetUrl}
            onChange={(event) => setWorksheetUrl(event.target.value)}
          />
          </div>
          <Button
            icon={<RefreshCw size={16} />}
            loading={syncMoodleQuestionsMutation.isPending}
            disabled={!canSyncQuestions || isWorksheetAutomationRunning}
            onClick={() => {
              void (async () => {
                let moduleXmlForSync = props.moduleXml.trim();

                if (props.onPrepareForSync) {
                  const prepared = await prepareSyncArtifacts();
                  if (!prepared) {
                    return;
                  }

                  moduleXmlForSync = prepared.moduleXml;
                }

                return syncMoodleQuestionsMutation.mutateAsync({
                  editUrl: worksheetUrl.trim(),
                  moduleXml: moduleXmlForSync,
                  clearExisting: true,
                  respectPageNumbers: false,
                });
              })()
                .then((result) => {
                  if (!result) {
                    return;
                  }

                  message.success(
                    `סונכרנו ${result.mappedQuestions} שאלות לדף העבודה. כעת יש ${result.finalSlotCount} slots.`,
                  );

                  if (result.clearedQuestions > 0) {
                    message.info(`נמחקו ${result.clearedQuestions} slots קיימים לפני הסנכרון.`);
                  }

                  if (result.missingQuestionNames.length > 0) {
                    message.warning(
                      `לא הותאמו ${result.missingQuestionNames.length} שאלות מתוך ה-XML.`,
                    );
                  }
                })
                .catch((error: unknown) => {
                  message.error(
                    error instanceof Error ? error.message : "סנכרון השאלות ל-Moodle נכשל.",
                  );
                });
            }}
          >
            סנכרן שאלות ל-Moodle
          </Button>
        </div>
        <Space wrap>
          <Tag color="blue">{`${orderedQuestions.length} שאלות`}</Tag>
          <Tag color="gold">שאלות בלבד</Tag>
          <Tag color="default">ללא split screen</Tag>
        </Space>
        <Typography.Paragraph>
          אם נדרשת הזדהות ל-Moodle, ייתכן שייפתח חלון דפדפן להזדהות ידנית לפי הגדרות השרת.
        </Typography.Paragraph>
      </Card>

      <Card className="moodle-guide__step" size="small">
        <div className="moodle-guide__step-title">
          <span className="moodle-guide__step-index">MBZ</span>
          <Archive size={18} />
          <Typography.Title level={5}>קובץ שחזור מתבנית</Typography.Title>
        </div>
        <Typography.Paragraph>
          העלה קובץ <code>mbz</code> קיים כדי לארוז לתוכו את <code>module_import.xml</code> ואת{" "}
          <code>split_pages.xml</code>. אם התבנית היא גיבוי של <code>quiz</code> או{" "}
          <code>moeworksheets</code>, המערכת תנסה לבנות גם גיבוי מלא מוכן לייבוא.
        </Typography.Paragraph>
        <Space wrap>
          <Button
            type="primary"
            icon={<UploadCloud size={16} />}
            loading={buildTemplateMbzMutation.isPending}
            disabled={!canBuildTemplateMbz}
            onClick={() => templateInputRef.current?.click()}
          >
            העלה תבנית שחזור ובנה MBZ
          </Button>
          <Tag color="blue">{`${orderedQuestions.length} שאלות`}</Tag>
          <Tag color="purple">{`${orderedPages.length} עמודים`}</Tag>
        </Space>
      </Card>

      <Space className="moodle-guide__footer-actions" wrap>
        <Button
          icon={<ClipboardCopy size={16} />}
          onClick={() => void copyToClipboard(JSON.stringify(guidePayload, null, 2), "JSON מדריך הועתק ללוח.")}
        >
          העתק מדריך JSON
        </Button>
        <Button
          icon={<Download size={16} />}
          onClick={downloadGuideJson}
        >
          הורד מדריך JSON
        </Button>
      </Space>
    </section>
  );
}
