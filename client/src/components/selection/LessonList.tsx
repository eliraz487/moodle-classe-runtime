import { ArrowLeftOutlined } from "@ant-design/icons";
import { Card, Empty, Image, Input, Select, Space, Spin, Typography } from "antd";
import type { Lesson } from "../../types/domain";
import type { LessonSortOption } from "../../functions/lessonListSortAndFilter";

const IMAGE_FALLBACK =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 480 270'><rect width='480' height='270' fill='%23e2e8f0'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' fill='%2364748b' font-family='Rubik, Segoe UI, sans-serif' font-size='18'>No Image</text></svg>",
  );

type LessonListProps = {
  lessons: Lesson[];
  selectedLessonId: string;
  selectedUnitName: string;
  loading: boolean;
  searchQuery: string;
  sortOption: LessonSortOption;
  onSearchQueryChange: (nextQuery: string) => void;
  onSortOptionChange: (nextSort: LessonSortOption) => void;
  onSelectLesson: (lessonId: string) => void;
};

type LessonCardImageProps = {
  imageUrl?: string;
  alt: string;
};

function LessonCardImage(props: LessonCardImageProps) {
  if (!props.imageUrl) {
    return <div className="lesson-list__card-image lesson-list__card-image--placeholder" />;
  }

  return (
    <Image
      className="lesson-list__card-image"
      src={props.imageUrl}
      alt={props.alt}
      preview={false}
      fallback={IMAGE_FALLBACK}
    />
  );
}

function formatTaskCount(count: number | null | undefined): string {
  if (typeof count !== "number") {
    return "משימות לא זמינות";
  }

  return `${count} משימות`;
}

function formatSectionType(lesson: Lesson): string {
  return lesson.lessonSectionType?.trim() || lesson.lessonSectionTypeKey?.trim() || "שיעור";
}

const sortOptions: Array<{ label: string; value: LessonSortOption }> = [
  { label: "סדר באתר", value: "lesson_site_order" },
  { label: "LID עולה", value: "lesson_id_asc" },
  { label: "LID יורד", value: "lesson_id_desc" },
  { label: "שם א-ת", value: "lesson_name_asc" },
  { label: "שם ת-א", value: "lesson_name_desc" },
];

export function LessonList(props: LessonListProps) {
  return (
    <section className="lesson-list panel">
      <div className="panel__head">
        <div className="lesson-list__heading">
          <Typography.Title level={4} className="panel__title">
            שיעורים
          </Typography.Title>
          {props.selectedUnitName ? (
            <Typography.Text className="lesson-list__unit-name">{props.selectedUnitName}</Typography.Text>
          ) : null}
        </div>
        <span className="lesson-list__count">{props.lessons.length} שיעורים</span>
      </div>

      <div className="lesson-list__controls">
        <Input.Search
          allowClear
          value={props.searchQuery}
          onChange={(event) => props.onSearchQueryChange(event.target.value)}
          placeholder="חיפוש לפי שם שיעור"
          className="lesson-list__search"
        />

        <Space className="lesson-list__sort-wrap" size={8}>
          <Typography.Text className="lesson-list__sort-label">מיון:</Typography.Text>
          <Select<LessonSortOption>
            value={props.sortOption}
            options={sortOptions}
            onChange={(value) => props.onSortOptionChange(value)}
            className="lesson-list__sort"
          />
        </Space>
      </div>

      {props.loading ? (
        <div className="lesson-list__loading">
          <Spin />
        </div>
      ) : null}

      {!props.loading && !props.selectedUnitName ? (
        <Empty
          className="lesson-list__empty-state"
          description="יש לבחור יחידה כדי לראות את השיעורים שלה."
        />
      ) : null}

      {!props.loading && props.selectedUnitName && props.lessons.length === 0 ? (
        <Empty className="lesson-list__empty-state" description="לא נמצאו שיעורים עבור היחידה שנבחרה." />
      ) : null}

      {!props.loading && props.selectedUnitName ? (
        <div className="lesson-list__grid">
          {props.lessons.map((lesson) => (
            <Card
              key={lesson.id}
              hoverable
              className={`lesson-list__card${props.selectedLessonId === lesson.id ? " lesson-list__card--active" : ""}`}
              styles={{ body: { padding: 0 } }}
              onClick={() => props.onSelectLesson(lesson.id)}
            >
              <div className="lesson-list__row">
                <LessonCardImage imageUrl={lesson.imageUrl} alt={lesson.name} />

                <div className="lesson-list__card-body">
                  <div className="lesson-list__card-topline">
                    <span className="lesson-list__card-id">LID {lesson.lid}</span>
                    <span className="lesson-list__card-type">{formatSectionType(lesson)}</span>
                  </div>
                  <Typography.Title level={5} className="lesson-list__card-title">
                    {lesson.name}
                  </Typography.Title>
                  <Typography.Paragraph className="lesson-list__card-meta">
                    מעבר למשימות Classe של השיעור, בחירה וסינון לפני יצירת Moodle.
                  </Typography.Paragraph>
                </div>

                <div className="lesson-list__row-stats">
                  <strong>{formatTaskCount(lesson.taskCount)}</strong>
                  <span>{lesson.externalLessonId ? `מזהה ${lesson.externalLessonId}` : `אינדקס ${lesson.index + 1}`}</span>
                </div>

                <div className="lesson-list__row-action" aria-hidden="true">
                  <span>פתיחת משימות</span>
                  <ArrowLeftOutlined />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : null}
    </section>
  );
}
