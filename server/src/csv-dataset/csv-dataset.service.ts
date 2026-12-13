import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ClasseApiClient } from "./classe-api.client";
import { parseSafrut5781UnitTitle } from "../library-data/safrut5781Categories";
import { getSafrutmmWorkPlacementByTitle } from "../library-data/safrutmmWorks";
import {
  type ClasseLessonSectionTypeKey,
  getClasseLiveLessonSectionType,
} from "../library-data/classeLiveLessonSectionTypes";

type RecordLike = Record<string, unknown>;

type PayloadResponse = {
  payloads: Array<Record<string, unknown>>;
  rejected: Array<{ taskId: string; reason: string }>;
  sourcePayloads?: Array<Record<string, unknown>>;
};

type TaskPayloadOptions = {
  useClasseLive?: boolean;
  classeUsername?: string;
  classePassword?: string;
  lessonId?: string;
};

type ClasseTaskListPayload = {
  tasks: RecordLike[];
  rawPayload: Record<string, unknown>;
};

type ClasseTaskSummary = {
  id: string;
  externalTaskId: string;
  index: number;
  title: string;
  taskType: string;
  widgetTypes: string[];
  payloadItemCount: number;
};

type DatasetDescriptor = {
  id: string;
  originalFileName: string;
  kind: "live" | "library";
  unitCount: number | null;
  libraryId?: string;
  libraryUnits?: RecordLike[];
};

const LIVE_DATASET_ID = "classe-live";
const LIBRARY_DATASET_PREFIX = "classe-library-";
const LIBRARIES_PRODUCT_QUERY = "default";
const LIBRARY_CACHE_TTL_MS = 60_000;
const UNITS_YEARS_QUERY = "[2026,2025,2024]";
const CLASSE_LIBRARY_3_DATASET_ID = "classe-library-3";
const SOURCE_SLIDE_TASK_ID_PREFIX = "source-slide:";

@Injectable()
export class CsvDatasetService {
  private readonly logger = new Logger(CsvDatasetService.name);
  private librariesCache: { value: DatasetDescriptor[]; expiresAt: number } | null = null;
  private readonly libraryUnitAccessCache = new Map<string, string>();

  constructor(
    @Inject(ClasseApiClient)
    private readonly classeApiClient: ClasseApiClient,
  ) {}

  async listDatasets(): Promise<
    Array<{
      id: string;
      originalFileName: string;
      status: string;
      rowCount: number | null;
      unitCount: number | null;
      lessonCount: number | null;
      taskCount: number | null;
      parseErrorCount: number;
      failedReason: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>
  > {
    const now = new Date();
    const [liveUnitCount, libraryDatasets] = await Promise.all([
      this.fetchLiveDatasetUnitCount(),
      this.fetchLibraryDatasets().catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to resolve library datasets: ${message}`);
        return [];
      }),
    ]);

    return [this.createReadyDatasetSummary(this.createLiveDatasetDescriptor(liveUnitCount), now)].concat(
      libraryDatasets.map((dataset) => this.createReadyDatasetSummary(dataset, now)),
    );
  }

  async getDatasetStatus(datasetId: string): Promise<{
    id: string;
    status: string;
    originalFileName: string;
    parseErrorCount: number;
    parseErrors: Array<unknown>;
    rowCount: number | null;
    unitCount: number | null;
    lessonCount: number | null;
    taskCount: number | null;
    failedReason: string | null;
    latestJob: {
      id: string;
      datasetId: string;
      status: string;
      progressPercent: number;
      error: string | null;
      startedAt: Date | null;
      finishedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    } | null;
  }> {
    const dataset = await this.resolveDatasetDescriptor(datasetId);

    return {
      id: dataset.id,
      status: "ready",
      originalFileName: dataset.originalFileName,
      parseErrorCount: 0,
      parseErrors: [],
      rowCount: null,
      unitCount: dataset.unitCount,
      lessonCount: null,
      taskCount: null,
      failedReason: null,
      latestJob: null,
    };
  }

  async deleteDataset(datasetId: string): Promise<void> {
    if (!datasetId) {
      throw new NotFoundException("Dataset was not found");
    }
  }

  async listUnits(
    datasetId: string,
    externalUnitIdQuery?: string,
  ): Promise<
    Array<{
      categoryName: string | null;
      cluster: string | null;
      id: string;
      externalUnitId: string;
      pair: string | null;
      name: string;
      workTitle: string | null;
      imageUrl: string | null;
      genre: string | null;
      lessonCount: number | null;
      taskCount: number | null;
    }>
  > {
    type UnitListEntry = {
      categoryName: string | null;
      cluster: string | null;
      id: string;
      externalUnitId: string;
      pair: string | null;
      name: string;
      workTitle: string | null;
      imageUrl: string | null;
      genre: string | null;
      lessonCount: number | null;
      taskCount: number | null;
    };

    const dataset = await this.resolveDatasetDescriptor(datasetId);
    const sourceUnits =
      dataset.kind === "library"
        ? dataset.libraryUnits ?? []
        : (
            await this.classeApiClient.fetchListPayload(
              `/units/?my_units=true&get_cat_name=true&limit=10000&years=${encodeURIComponent(
                UNITS_YEARS_QUERY,
              )}`,
            )
          ).results;

    const normalizedFilter = (externalUnitIdQuery ?? "").trim().toLowerCase();

    const units = sourceUnits
      .map((unit): UnitListEntry | null => {
        const id = String(unit.id ?? "").trim();
        if (!id) {
          return null;
        }

        const externalUnitId = String(unit.punitid ?? unit.id ?? "").trim() || id;
        const unitName = String(unit.nameunit ?? unit.name ?? `יחידה ${id}`);
        const safrutPlacement = getSafrutmmWorkPlacementByTitle(unitName);
        const safrut5781TitleParts = this.isClasseLibrary3Dataset(dataset.id)
          ? parseSafrut5781UnitTitle(unitName)
          : null;
        if (
          normalizedFilter &&
          !id.toLowerCase().includes(normalizedFilter) &&
          !externalUnitId.toLowerCase().includes(normalizedFilter)
        ) {
          return null;
        }

        return {
          cluster: safrutPlacement?.cluster ?? null,
          id,
          categoryName: safrut5781TitleParts?.categoryName ?? null,
          externalUnitId,
          pair: safrutPlacement?.pair ?? null,
          name: unitName,
          workTitle: safrut5781TitleParts?.workTitle ?? null,
          imageUrl: this.normalizeNullableString(unit.image),
          genre:
            safrutPlacement?.genre ??
            safrut5781TitleParts?.categoryName ??
            this.normalizeNullableString(unit.category_name),
          lessonCount: null,
          taskCount: null,
        };
      });

    return units
      .filter((unit): unit is UnitListEntry => unit !== null)
      .sort((left, right) => left.name.localeCompare(right.name, "he"));
  }

  async listLessons(
    datasetId: string,
    unitId: string,
  ): Promise<
    Array<{
      id: string;
      externalLessonId: string;
      index: number;
      lid: number;
      lessonSectionType: string | null;
      lessonSectionTypeKey: ClasseLessonSectionTypeKey | null;
      name: string;
      imageUrl: string | null;
      taskCount: number | null;
    }>
  > {
    type LessonListEntry = {
      id: string;
      externalLessonId: string;
      index: number;
      lid: number;
      lessonSectionType: string | null;
      lessonSectionTypeKey: ClasseLessonSectionTypeKey | null;
      name: string;
      imageUrl: string | null;
      taskCount: number | null;
    };

    const normalizedUnitId = String(unitId ?? "").trim();
    if (!normalizedUnitId) {
      throw new BadRequestException("unitId is required");
    }

    const dataset = await this.resolveDatasetDescriptor(datasetId);
    if (dataset.kind === "library") {
      const unit = await this.fetchAccessibleLibraryUnit(dataset, normalizedUnitId);
      const lessons = Array.isArray(unit.lessons)
        ? unit.lessons.filter(
            (lesson): lesson is RecordLike =>
              typeof lesson === "object" && lesson !== null && !Array.isArray(lesson),
          )
        : [];

      return lessons
        .map((lesson): LessonListEntry | null => {
          const id = String(lesson.id ?? "").trim();
          if (!id) {
            return null;
          }

          const lid = this.toNumberOrDefault(lesson.lid, this.toNumberOrDefault(lesson.id, 0));
          const index = this.toNumberOrDefault(lesson.index, lid);
          const externalLessonId = String(lesson.lid ?? lesson.id ?? "").trim() || id;
          const lessonSectionType = this.resolveLessonSectionType(dataset.id, id, lesson);
          const taskCount = this.isClasseLibrary3Dataset(dataset.id)
            ? this.flattenClasseLibrary3LessonEntries(lesson).length
            : (() => {
                const slides = Array.isArray(lesson.slides)
                  ? lesson.slides.filter(
                      (slide): slide is RecordLike =>
                        typeof slide === "object" &&
                        slide !== null &&
                        !Array.isArray(slide),
                    )
                  : [];
                return slides.reduce((total, slide) => {
                  const tasks = Array.isArray(slide.tasks)
                    ? slide.tasks.filter(
                        (task) => typeof task === "object" && task !== null,
                      ).length
                    : 0;
                  return total + tasks;
                }, 0);
              })();

          return {
            id,
            externalLessonId,
            index,
            lid,
            lessonSectionType: lessonSectionType?.sectionTypeLabel ?? null,
            lessonSectionTypeKey: lessonSectionType?.sectionTypeKey ?? null,
            name: String(lesson.name ?? `שיעור ${id}`),
            imageUrl: this.normalizeNullableString(lesson.image),
            taskCount,
          };
        })
        .filter((lesson): lesson is LessonListEntry => lesson !== null)
        .sort(
          (left, right) =>
            left.index - right.index ||
            left.lid - right.lid ||
            left.name.localeCompare(right.name, "he"),
        );
    }

    const payload = await this.classeApiClient.fetchListPayload(
      `/lesson/?unit_id=${encodeURIComponent(normalizedUnitId)}`,
    );

    const baseLessons = payload.results
      .map((lesson): LessonListEntry | null => {
        const id = String(lesson.id ?? "").trim();
        if (!id) {
          return null;
        }

        const lid = this.toNumberOrDefault(lesson.lid, this.toNumberOrDefault(lesson.id, 0));
        const index = this.toNumberOrDefault(lesson.index, lid);
        const externalLessonId = String(lesson.lid ?? lesson.id ?? "").trim() || id;
        const lessonSectionType = this.resolveLessonSectionType(dataset.id, id, lesson);

        return {
          id,
          externalLessonId,
          index,
          lid,
          lessonSectionType: lessonSectionType?.sectionTypeLabel ?? null,
          lessonSectionTypeKey: lessonSectionType?.sectionTypeKey ?? null,
          name: String(lesson.name ?? `שיעור ${id}`),
          imageUrl: this.normalizeNullableString(lesson.image),
          taskCount: null,
        };
      })
      .filter((lesson): lesson is LessonListEntry => lesson !== null);

    const taskCountByLessonId = new Map(
      await Promise.all(
        baseLessons.map(async (lesson) => [lesson.id, await this.fetchTaskCountForLesson(lesson.id)] as const),
      ),
    );

    return baseLessons
      .map((lesson) => ({
        ...lesson,
        taskCount: taskCountByLessonId.get(lesson.id) ?? null,
      }))
      .sort(
        (left, right) =>
          left.index - right.index ||
          left.lid - right.lid ||
          left.name.localeCompare(right.name, "he"),
      );
  }

  async getLesson(
    datasetId: string,
    lessonId: string,
  ): Promise<{
    id: string;
    unitId: string;
    externalLessonId: string;
    index: number;
    lid: number;
    lessonSectionType: string | null;
    lessonSectionTypeKey: ClasseLessonSectionTypeKey | null;
    name: string;
    imageUrl: string | null;
    taskCount: number | null;
  }> {
    const normalizedLessonId = String(lessonId ?? "").trim();
    if (!normalizedLessonId) {
      throw new BadRequestException("lessonId is required");
    }

    const lesson = await this.classeApiClient.fetchObject(
      `/lesson/${encodeURIComponent(normalizedLessonId)}/`,
    );
    const id = String(lesson.id ?? normalizedLessonId);
    const lid = this.toNumberOrDefault(lesson.lid, this.toNumberOrDefault(lesson.id, 0));
    const index = this.toNumberOrDefault(lesson.index, lid);
    const lessonSectionType = this.resolveLessonSectionType(
      datasetId,
      normalizedLessonId,
      lesson,
    );
    const taskCount = this.isClasseLibrary3Dataset(datasetId)
      ? this.flattenClasseLibrary3LessonEntries(lesson).length
      : await this.fetchTaskCountForLesson(normalizedLessonId);

    return {
      id,
      unitId: String(lesson.unit ?? ""),
      externalLessonId: String(lesson.lid ?? lesson.id ?? id),
      index,
      lid,
      lessonSectionType: lessonSectionType?.sectionTypeLabel ?? null,
      lessonSectionTypeKey: lessonSectionType?.sectionTypeKey ?? null,
      name: String(lesson.name ?? `שיעור ${id}`),
      imageUrl: this.normalizeNullableString(lesson.image),
      taskCount,
    };
  }

  async listTasks(
    datasetId: string,
    lessonId: string,
  ): Promise<
    Array<{
      id: string;
      externalTaskId: string;
      index: number;
      title: string;
      taskType: string;
      widgetTypes: string[];
      payloadItemCount: number;
    }>
  > {
    const normalizedLessonId = String(lessonId ?? "").trim();
    if (!normalizedLessonId) {
      throw new BadRequestException("lessonId is required");
    }

    if (this.isClasseLibrary3Dataset(datasetId)) {
      const lesson = await this.fetchClasseLessonById(normalizedLessonId);
      return this.normalizeClasseLibrary3LessonSummaries(lesson);
    }

    const payload = await this.classeApiClient.fetchListPayload(
      `/task/?lesson=${encodeURIComponent(normalizedLessonId)}&limit=1000`,
    );

    return payload.results
      .map((task) => this.normalizeClasseTaskSummary(task))
      .filter(
        (
          task,
        ): task is {
          id: string;
          externalTaskId: string;
          index: number;
          title: string;
          taskType: string;
          widgetTypes: string[];
          payloadItemCount: number;
        } => task !== null,
      );
  }

  async getTaskPayloads(
    datasetId: string,
    taskIds: string[],
    options: TaskPayloadOptions = {},
  ): Promise<PayloadResponse> {
    if (!Array.isArray(taskIds) || taskIds.length === 0) {
      throw new BadRequestException("taskIds must be a non-empty array");
    }

    const uniqueTaskIds = [
      ...new Set(taskIds.map((taskId) => String(taskId ?? "").trim()).filter(Boolean)),
    ];
    if (uniqueTaskIds.length === 0) {
      throw new BadRequestException("taskIds must contain valid task ids");
    }

    const token = await this.classeApiClient.getJwtToken(options);
    const payloads: Array<Record<string, unknown>> = [];
    const rejected: Array<{ taskId: string; reason: string }> = [];
    const sourcePayloads: Array<Record<string, unknown>> = [];
    const taskById = new Map<string, Record<string, unknown>>();
    const selectedTaskIdsSet = new Set(uniqueTaskIds);
    let orderedTaskIds: string[] = uniqueTaskIds;

    const lessonId = String(options.lessonId ?? "").trim();
    if (lessonId && this.isClasseLibrary3Dataset(datasetId)) {
      const lesson = await this.fetchClasseLessonById(lessonId, token);
      sourcePayloads.push(lesson);
      const lessonEntries = this.flattenClasseLibrary3LessonEntries(lesson);
      const syntheticSourceIds = new Set(
        lessonEntries
          .filter((task) => this.isSyntheticSourceSlideTask(task))
          .map((task) => String(task.id ?? "").trim())
          .filter(Boolean),
      );
      const regularIds = lessonEntries
        .filter((task) => !this.isSyntheticSourceSlideTask(task))
        .map((task) => String(task.id ?? "").trim())
        .filter(Boolean);
      const selectedRegularCount = regularIds.filter((taskId) =>
        selectedTaskIdsSet.has(taskId),
      ).length;
      const shouldAutoIncludeSourceSlides =
        regularIds.length > 0 && selectedRegularCount === regularIds.length;
      orderedTaskIds = lessonEntries
        .map((task) => String(task.id ?? "").trim())
        .filter(
          (taskId) =>
            taskId &&
            (selectedTaskIdsSet.has(taskId) ||
              (shouldAutoIncludeSourceSlides && syntheticSourceIds.has(taskId))),
        );

      lessonEntries.forEach((task) => {
        const id = String(task.id ?? "").trim();
        if (id) {
          taskById.set(id, task);
        }
      });
    } else if (lessonId) {
      const lessonPayload = await this.fetchClasseTasksByLessonLid(lessonId, token);
      sourcePayloads.push(lessonPayload.rawPayload);
      const lessonOrderIds: string[] = [];

      lessonPayload.tasks.forEach((task) => {
        const id = String(task.id ?? "").trim();
        if (id) {
          taskById.set(id, task);
          lessonOrderIds.push(id);
        }
      });

      orderedTaskIds = lessonOrderIds.filter((taskId) => selectedTaskIdsSet.has(taskId));
    } else {
      await Promise.all(
        uniqueTaskIds.map(async (taskId) => {
          try {
            const task = await this.fetchClasseTaskById(taskId, token);
            taskById.set(taskId, task);
            sourcePayloads.push({
              count: 1,
              next: null,
              previous: null,
              results: [task],
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "failed";
            this.logger.warn(`Failed to fetch Classe taskId=${taskId}: ${message}`);
          }
        }),
      );
    }

    orderedTaskIds.forEach((taskId) => {
      const task = taskById.get(taskId);
      if (!task) {
        return;
      }

      payloads.push({
        count: 1,
        results: [task],
      });
    });

    uniqueTaskIds
      .filter((taskId) => !taskById.has(taskId))
      .forEach((taskId) => {
        rejected.push({
          taskId,
          reason: "Task payload was not found in Classe API",
        });
      });

    return {
      payloads,
      rejected,
      sourcePayloads,
    };
  }

  private normalizeClasseTaskSummary(task: RecordLike): {
    id: string;
    externalTaskId: string;
    index: number;
    title: string;
    taskType: string;
    widgetTypes: string[];
    payloadItemCount: number;
  } | null {
    const id = String(task.id ?? "").trim();
    if (!id) {
      return null;
    }

    const taskType = this.extractWidgetTypeFromClasseTask(task);
    return {
      id,
      externalTaskId: id,
      index: this.toNumberOrDefault(task.index, 0),
      title: this.extractTaskTitle(task),
      taskType,
      widgetTypes: taskType ? [taskType] : [],
      payloadItemCount: 1,
    };
  }

  private extractWidgetTypeFromClasseTask(task: RecordLike): string {
    const data = this.asRecord(task.data);
    const widget = this.asRecord(task.widget);

    const candidates = [data.type, widget.jstype, task.type]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);

    return candidates[0] ?? "unknown";
  }

  private extractTaskTitle(task: RecordLike): string {
    const data = this.asRecord(task.data);
    const raw = [data.title, data.text, data.html]
      .map((value) => String(value ?? "").trim())
      .find((value) => Boolean(value));

    if (!raw) {
      return `משימה ${String(task.id ?? "")}`;
    }

    const text = raw
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!text) {
      return `משימה ${String(task.id ?? "")}`;
    }

    return text.length > 120 ? `${text.slice(0, 117)}...` : text;
  }

  private isClasseLibrary3Dataset(datasetId: string): boolean {
    return String(datasetId ?? "").trim() === CLASSE_LIBRARY_3_DATASET_ID;
  }

  private async fetchClasseLessonById(
    lessonId: string,
    token?: string,
  ): Promise<RecordLike> {
    const lesson = await this.classeApiClient.fetchObject(
      `/lesson/${encodeURIComponent(lessonId)}/`,
      token,
    );

    if (Array.isArray(lesson.slides)) {
      return lesson;
    }

    const unitCandidate = this.asRecord(lesson.unit);
    const unitId = [unitCandidate.id, lesson.unit]
      .map((value) => String(value ?? "").trim())
      .find(Boolean);
    if (!unitId) {
      return lesson;
    }

    const unit = await this.classeApiClient.fetchObject(
      `/unit/${encodeURIComponent(unitId)}/`,
      token,
    );
    const fullLesson = Array.isArray(unit.lessons)
      ? unit.lessons.find(
          (item) =>
            typeof item === "object" &&
            item !== null &&
            !Array.isArray(item) &&
            String((item as RecordLike).id ?? "").trim() === lessonId,
        )
      : null;

    return typeof fullLesson === "object" && fullLesson !== null && !Array.isArray(fullLesson)
      ? (fullLesson as RecordLike)
      : lesson;
  }

  private async fetchAccessibleLibraryUnit(
    dataset: DatasetDescriptor,
    unitId: string,
  ): Promise<RecordLike> {
    try {
      return await this.classeApiClient.fetchObject(
        `/unit/${encodeURIComponent(unitId)}/`,
      );
    } catch (error) {
      if (!this.isClassePermissionError(error) || !dataset.libraryId) {
        throw error;
      }
    }

    const accessibleUnitId = await this.resolveAccessibleLibraryUnitId(
      dataset,
      unitId,
    );

    return this.classeApiClient.fetchObject(
      `/unit/${encodeURIComponent(accessibleUnitId)}/`,
    );
  }

  private async resolveAccessibleLibraryUnitId(
    dataset: DatasetDescriptor,
    sourceUnitId: string,
  ): Promise<string> {
    const cacheKey = `${dataset.id}:${sourceUnitId}`;
    const cached = this.libraryUnitAccessCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const existingCopyId = await this.findExistingCopiedLibraryUnitId(sourceUnitId);
    if (existingCopyId) {
      this.libraryUnitAccessCache.set(cacheKey, existingCopyId);
      return existingCopyId;
    }

    const parsedSourceUnitId = Number(sourceUnitId);
    const parsedLibraryId = Number(dataset.libraryId);
    const copiedUnit = await this.classeApiClient.postObject("/units/", {
      srcunitid: Number.isFinite(parsedSourceUnitId) ? parsedSourceUnitId : sourceUnitId,
      library_id: Number.isFinite(parsedLibraryId) ? parsedLibraryId : dataset.libraryId,
    });
    const copiedUnitId = String(copiedUnit.id ?? "").trim();
    if (!copiedUnitId) {
      throw new BadRequestException(
        `Classe did not return an accessible copy for library unit ${sourceUnitId}`,
      );
    }

    this.libraryUnitAccessCache.set(cacheKey, copiedUnitId);
    return copiedUnitId;
  }

  private async findExistingCopiedLibraryUnitId(
    sourceUnitId: string,
  ): Promise<string | null> {
    const payload = await this.classeApiClient.fetchListPayload(
      `/units/?my_units=true&get_cat_name=true&limit=10000&years=${encodeURIComponent(
        UNITS_YEARS_QUERY,
      )}`,
    );
    const match = payload.results.find(
      (unit) => String(unit.punitid ?? "").trim() === sourceUnitId,
    );

    const id = String(match?.id ?? "").trim();
    return id || null;
  }

  private isClassePermissionError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /\(403\)|permission/i.test(message);
  }

  private getClasseLessonSlides(lesson: RecordLike): RecordLike[] {
    const slides = Array.isArray(lesson.slides)
      ? lesson.slides.filter(
          (slide): slide is RecordLike =>
            typeof slide === "object" && slide !== null && !Array.isArray(slide),
        )
      : [];

    return slides.sort(
      (left, right) =>
        this.toNumberOrDefault(left.fullindex, this.toNumberOrDefault(left.index, 0)) -
          this.toNumberOrDefault(right.fullindex, this.toNumberOrDefault(right.index, 0)) ||
        this.toNumberOrDefault(left.id, 0) - this.toNumberOrDefault(right.id, 0),
    );
  }

  private flattenClasseLibrary3LessonEntries(lesson: RecordLike): RecordLike[] {
    const entries: RecordLike[] = [];

    this.getClasseLessonSlides(lesson).forEach((slide) => {
      const sourceTask = this.buildClasseSourceSlideTask(slide);
      if (sourceTask) {
        entries.push(sourceTask);
      }

      const tasks = Array.isArray(slide.tasks)
        ? slide.tasks.filter(
            (task): task is RecordLike =>
              typeof task === "object" && task !== null && !Array.isArray(task),
          )
        : [];

      tasks
        .sort(
          (left, right) =>
            this.toNumberOrDefault(left.index, 0) - this.toNumberOrDefault(right.index, 0) ||
            this.toNumberOrDefault(left.id, 0) - this.toNumberOrDefault(right.id, 0),
        )
        .forEach((task) => {
          entries.push(task);
        });
    });

    return entries;
  }

  private normalizeClasseLibrary3LessonSummaries(
    lesson: RecordLike,
  ): ClasseTaskSummary[] {
    return this.flattenClasseLibrary3LessonEntries(lesson)
      .map((task, lessonIndex) =>
        this.isSyntheticSourceSlideTask(task)
          ? this.normalizeClasseSourceSlideSummary(task, lessonIndex)
          : this.normalizeClasseTaskSummaryWithLessonIndex(task, lessonIndex),
      )
      .filter((task): task is ClasseTaskSummary => task !== null);
  }

  private normalizeClasseTaskSummaryWithLessonIndex(
    task: RecordLike,
    lessonIndex: number,
  ): ClasseTaskSummary | null {
    const summary = this.normalizeClasseTaskSummary(task);
    if (!summary) {
      return null;
    }

    return {
      ...summary,
      index: lessonIndex,
    };
  }

  private buildClasseSourceSlideTask(slide: RecordLike): RecordLike | null {
    const slideId = String(slide.id ?? "").trim();
    if (!slideId) {
      return null;
    }

    const source = this.asRecord(slide.source);
    const sourcePath = this.normalizeNullableString(source.path);
    if (!sourcePath) {
      return null;
    }

    const isRenderableSourceSlide =
      this.toNumberOrDefault(source.split, 0) === 1 ||
      this.toNumberOrDefault(slide.typeblock, 0) === 1 ||
      this.toNumberOrDefault(slide.page, 0) > 0;
    if (!isRenderableSourceSlide) {
      return null;
    }

    const slideNumber = this.toNumberOrDefault(slide.id, 0);
    const sourcePage = this.toNumberOrDefault(slide.page, 0);
    const summaryTitle =
      sourcePage > 0 ? `עמוד מקור ${sourcePage}` : "עמוד מקור";

    return {
      id: `${SOURCE_SLIDE_TASK_ID_PREFIX}${slideId}`,
      index: 0,
      area: 2,
      slide: slideNumber,
      data: {
        type: "urlLinkQuestion",
        title: "",
        src: this.buildClasseSourceSlideUrl(sourcePath),
      },
      widget: {
        jstype: "sourceSlide",
      },
      __sourceSlideSummaryTitle: summaryTitle,
    };
  }

  private buildClasseSourceSlideUrl(sourcePath: string): string {
    const normalizedPath = sourcePath.replace(/^\/+/, "");
    const authBaseUrl = (
      process.env.CLASSE_AUTH_BASE_URL ??
      process.env.CLASSE_API_BASE_URL?.replace(/\/api$/i, "") ??
      "https://www.classe.world"
    ).replace(/\/+$/, "");

    return new URL(`uploads/public/${normalizedPath}`, `${authBaseUrl}/`).toString();
  }

  private isSyntheticSourceSlideTask(task: RecordLike): boolean {
    const id = String(task.id ?? "").trim();
    return id.startsWith(SOURCE_SLIDE_TASK_ID_PREFIX);
  }

  private normalizeClasseSourceSlideSummary(
    task: RecordLike,
    lessonIndex: number,
  ): ClasseTaskSummary | null {
    const id = String(task.id ?? "").trim();
    if (!id) {
      return null;
    }

    const title =
      this.normalizeNullableString(task.__sourceSlideSummaryTitle) ?? "עמוד מקור";

    return {
      id,
      externalTaskId: id,
      index: lessonIndex,
      title,
      taskType: "sourceSlide",
      widgetTypes: ["urlLinkQuestion"],
      payloadItemCount: 1,
    };
  }

  private async fetchClasseTasksByLessonLid(
    lessonLid: string,
    token: string,
  ): Promise<ClasseTaskListPayload> {
    const payload = await this.classeApiClient.fetchListPayload(
      `/task/?lesson=${encodeURIComponent(lessonLid)}&limit=1000`,
      token,
    );

    return {
      tasks: payload.results,
      rawPayload: payload.rawPayload,
    };
  }

  private async fetchClasseTaskById(
    taskId: string,
    token: string,
  ): Promise<RecordLike> {
    return this.classeApiClient.fetchObject(`/task/${encodeURIComponent(taskId)}/`, token);
  }

  private asRecord(value: unknown): RecordLike {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as RecordLike;
    }
    return {};
  }

  private toNumberOrDefault(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private normalizeNullableString(value: unknown): string | null {
    if (typeof value !== "string") {
      return null;
    }
    const normalized = value.trim();
    return normalized || null;
  }

  private resolveLessonSectionType(
    datasetId: string,
    lessonId: string | number | null | undefined,
    lesson?: RecordLike | null,
  ) {
    const normalizedDatasetId = String(datasetId ?? "").trim();
    if (this.isClasseLibrary3Dataset(normalizedDatasetId)) {
      return this.resolveClasseTypelessonSectionType(lesson);
    }

    if (normalizedDatasetId !== LIVE_DATASET_ID) {
      return null;
    }

    return getClasseLiveLessonSectionType(lessonId);
  }

  private resolveClasseTypelessonSectionType(lesson?: RecordLike | null): {
    sectionTypeKey: ClasseLessonSectionTypeKey;
    sectionTypeLabel: string;
  } | null {
    const typelesson = Number(lesson?.typelesson);
    if (!Number.isFinite(typelesson)) {
      return null;
    }

    if (typelesson === 4) {
      return {
        sectionTypeKey: "intro",
        sectionTypeLabel: "הקדמה ומבוא",
      };
    }

    if (typelesson === 5) {
      return {
        sectionTypeKey: "reading",
        sectionTypeLabel: "עיון וניתוח",
      };
    }

    if (typelesson === 6) {
      return {
        sectionTypeKey: "echo",
        sectionTypeLabel: "הדהוד",
      };
    }

    if (typelesson === 7) {
      return {
        sectionTypeKey: "bagrut",
        sectionTypeLabel: "שאלת בגרות",
      };
    }

    if (typelesson === 8) {
      return {
        sectionTypeKey: "teacherGuide",
        sectionTypeLabel: "מדריך למורה",
      };
    }

    return null;
  }

  private createReadyDatasetSummary(dataset: DatasetDescriptor, now: Date) {
    return {
      id: dataset.id,
      originalFileName: dataset.originalFileName,
      status: "ready",
      rowCount: null,
      unitCount: dataset.unitCount,
      lessonCount: null,
      taskCount: null,
      parseErrorCount: 0,
      failedReason: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  private createLiveDatasetDescriptor(unitCount: number | null): DatasetDescriptor {
    return {
      id: LIVE_DATASET_ID,
      originalFileName: "classe.live",
      kind: "live",
      unitCount,
    };
  }

  private buildLibraryDatasetId(libraryId: string): string {
    return `${LIBRARY_DATASET_PREFIX}${libraryId}`;
  }

  private parseLibraryDatasetId(datasetId: string): string | null {
    if (!datasetId.startsWith(LIBRARY_DATASET_PREFIX)) {
      return null;
    }

    const libraryId = datasetId.slice(LIBRARY_DATASET_PREFIX.length).trim();
    return libraryId || null;
  }

  private async resolveDatasetDescriptor(datasetId: string): Promise<DatasetDescriptor> {
    const normalizedDatasetId = String(datasetId ?? "").trim() || LIVE_DATASET_ID;

    if (normalizedDatasetId === LIVE_DATASET_ID) {
      return this.createLiveDatasetDescriptor(await this.fetchLiveDatasetUnitCount());
    }

    const libraryId = this.parseLibraryDatasetId(normalizedDatasetId);
    if (!libraryId) {
      throw new NotFoundException("Dataset was not found");
    }

    const libraries = await this.fetchLibraryDatasets();
    const dataset = libraries.find((item) => item.id === normalizedDatasetId);

    if (!dataset) {
      throw new NotFoundException("Dataset was not found");
    }

    return dataset;
  }

  private async fetchLibraryDatasets(): Promise<DatasetDescriptor[]> {
    const cached = this.librariesCache;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const payload = await this.classeApiClient.fetchListPayload(
      `/libraries/?product=${encodeURIComponent(LIBRARIES_PRODUCT_QUERY)}`,
    );

    const datasets = payload.results
      .map((library): DatasetDescriptor | null => {
        const libraryId = String(library.id ?? "").trim();
        if (!libraryId) {
          return null;
        }

        const libraryUnits = Array.isArray(library.units)
          ? library.units.filter(
              (unit): unit is RecordLike =>
                typeof unit === "object" && unit !== null && !Array.isArray(unit),
            )
          : [];

        return {
          id: this.buildLibraryDatasetId(libraryId),
          originalFileName:
            this.normalizeNullableString(library.name) ?? `classe.library.${libraryId}`,
          kind: "library",
          unitCount: libraryUnits.length,
          libraryId,
          libraryUnits,
        };
      })
      .filter((dataset): dataset is DatasetDescriptor => dataset !== null)
      .sort((left, right) => left.originalFileName.localeCompare(right.originalFileName, "he"));

    this.librariesCache = {
      value: datasets,
      expiresAt: Date.now() + LIBRARY_CACHE_TTL_MS,
    };

    return datasets;
  }

  private async fetchLiveDatasetUnitCount(): Promise<number | null> {
    try {
      const payload = await this.classeApiClient.fetchListPayload(
        `/units/?my_units=true&get_cat_name=true&limit=10000&years=${encodeURIComponent(
          UNITS_YEARS_QUERY,
        )}`,
      );
      return payload.results.length;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to resolve live dataset unit count: ${message}`);
      return null;
    }
  }

  private async fetchTaskCountForLesson(lessonId: string): Promise<number | null> {
    try {
      const taskPayload = await this.classeApiClient.fetchListPayload(
        `/task/?lesson=${encodeURIComponent(lessonId)}&limit=1`,
      );

      return this.toNumberOrDefault(taskPayload.rawPayload.count, taskPayload.results.length);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to resolve task count for lesson ${lessonId}: ${message}`);
      return null;
    }
  }
}
