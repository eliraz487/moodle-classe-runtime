import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { normalizeCsvBuffer } from "../csv-dataset/csv-normalizer";
import { DatasetEntity } from "../csv-dataset/entities/dataset.entity";
import { LessonEntity } from "../csv-dataset/entities/lesson.entity";
import type { DatasetStatus, ImportJobStatus } from "../csv-dataset/entities/status";
import { TaskEntity } from "../csv-dataset/entities/task.entity";
import { UnitEntity } from "../csv-dataset/entities/unit.entity";
import { ImportJobEntity } from "./entities/import-job.entity";

type QueueItem = {
  datasetId: string;
  jobId: string;
  buffer: Buffer;
};

@Injectable()
export class ImportJobsService {
  private readonly logger = new Logger(ImportJobsService.name);
  private readonly queue: QueueItem[] = [];
  private isProcessing = false;

  constructor(
    @InjectRepository(DatasetEntity)
    private readonly datasetRepository: Repository<DatasetEntity>,
    @InjectRepository(ImportJobEntity)
    private readonly importJobRepository: Repository<ImportJobEntity>,
    @InjectRepository(UnitEntity)
    private readonly unitRepository: Repository<UnitEntity>,
    @InjectRepository(LessonEntity)
    private readonly lessonRepository: Repository<LessonEntity>,
    @InjectRepository(TaskEntity)
    private readonly taskRepository: Repository<TaskEntity>,
  ) {}

  async createImport(file: Express.Multer.File): Promise<{
    datasetId: string;
    jobId: string;
    status: DatasetStatus;
  }> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException("CSV file is required");
    }

    const dataset = await this.datasetRepository.save(
      this.datasetRepository.create({
        originalFileName: file.originalname || "dataset.csv",
        status: "queued",
        rowCount: 0,
        unitCount: 0,
        lessonCount: 0,
        taskCount: 0,
        parseErrorCount: 0,
        parseErrors: [],
        failedReason: null,
      }),
    );

    const job = await this.importJobRepository.save(
      this.importJobRepository.create({
        datasetId: dataset.id,
        status: "queued",
        progressPercent: 0,
        error: null,
        startedAt: null,
        finishedAt: null,
      }),
    );

    this.queue.push({
      datasetId: dataset.id,
      jobId: job.id,
      buffer: file.buffer,
    });

    void this.processQueue();

    return {
      datasetId: dataset.id,
      jobId: job.id,
      status: dataset.status,
    };
  }

  async getJobById(jobId: string): Promise<{
    id: string;
    datasetId: string;
    status: ImportJobStatus;
    progressPercent: number;
    error: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> {
    const job = await this.importJobRepository.findOne({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException("Import job was not found");
    }

    return {
      id: job.id,
      datasetId: job.datasetId,
      status: job.status,
      progressPercent: job.progressPercent,
      error: job.error,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  async getLatestJobForDataset(datasetId: string): Promise<ImportJobEntity | null> {
    return this.importJobRepository.findOne({
      where: { datasetId },
      order: { createdAt: "DESC" },
    });
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) {
      return;
    }

    this.isProcessing = true;

    while (this.queue.length > 0) {
      const nextItem = this.queue.shift();
      if (!nextItem) {
        continue;
      }

      await this.processSingle(nextItem);
    }

    this.isProcessing = false;
  }

  private async processSingle(item: QueueItem): Promise<void> {
    await this.setJobState(item.jobId, "processing", 5, {
      startedAt: new Date(),
      error: null,
      finishedAt: null,
    });
    await this.setDatasetState(item.datasetId, "processing");

    try {
      const normalized = normalizeCsvBuffer(item.buffer);
      await this.setJobState(item.jobId, "processing", 45);

      await this.datasetRepository.manager.transaction(async (manager) => {
        const unitEntities = normalized.units.map((unit) =>
          manager.create(UnitEntity, {
            datasetId: item.datasetId,
            externalUnitId: unit.externalUnitId,
            name: unit.name,
            imageUrl: unit.imageUrl,
            genre: unit.genre,
            raw: unit.raw,
          }),
        );
        const savedUnits =
          unitEntities.length > 0
            ? await manager.save(UnitEntity, unitEntities, { chunk: 200 })
            : [];
        const unitIdByExternalId = new Map<string, string>();
        savedUnits.forEach((unit) => {
          unitIdByExternalId.set(unit.externalUnitId, unit.id);
        });

        const lessonSeed = normalized.lessons
          .map((lesson) => {
            const unitId = unitIdByExternalId.get(lesson.unitExternalId);
            if (!unitId) {
              return null;
            }

            return {
              key: `${lesson.unitExternalId}:${lesson.externalLessonId}`,
              entity: manager.create(LessonEntity, {
                datasetId: item.datasetId,
                unitId,
                externalLessonId: lesson.externalLessonId,
                lid: lesson.lid,
                name: lesson.name,
                imageUrl: lesson.imageUrl,
                raw: lesson.raw,
              }),
            };
          })
          .filter((entry): entry is { key: string; entity: LessonEntity } => entry !== null);

        const lessonEntities = lessonSeed.map((entry) => entry.entity);
        const savedLessons =
          lessonEntities.length > 0
            ? await manager.save(LessonEntity, lessonEntities, { chunk: 200 })
            : [];

        const lessonIdByExternalKey = new Map<string, string>();
        lessonSeed.forEach((entry, index) => {
          const savedLesson = savedLessons[index];
          if (savedLesson) {
            lessonIdByExternalKey.set(entry.key, savedLesson.id);
          }
        });

        const taskEntities = normalized.tasks
          .map((task) => {
            const lessonKey = `${task.unitExternalId}:${task.externalLessonId}`;
            const lessonId = lessonIdByExternalKey.get(lessonKey);
            if (!lessonId) {
              return null;
            }

            return manager.create(TaskEntity, {
              datasetId: item.datasetId,
              lessonId,
              externalTaskId: task.externalTaskId,
              index: task.index,
              title: task.title,
              taskType: task.taskType,
              widgetTypes: task.widgetTypes,
              payloadItemCount: task.payloadItemCount,
              payload: task.payload,
              raw: task.raw,
            });
          })
          .filter((entity): entity is TaskEntity => entity !== null);

        if (taskEntities.length > 0) {
          await manager.save(TaskEntity, taskEntities, { chunk: 150 });
        }

        await manager.update(
          DatasetEntity,
          { id: item.datasetId },
          {
            status: "ready",
            rowCount: normalized.stats.rowCount,
            unitCount: savedUnits.length,
            lessonCount: savedLessons.length,
            taskCount: taskEntities.length,
            parseErrorCount: normalized.stats.parseErrorCount,
            parseErrors: normalized.stats.parseErrors,
            failedReason: null,
          },
        );
      });

      await this.setJobState(item.jobId, "completed", 100, {
        finishedAt: new Date(),
      });
      this.logger.log(`CSV import completed datasetId=${item.datasetId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "CSV import failed";
      this.logger.error(`CSV import failed datasetId=${item.datasetId}: ${message}`);

      await this.setDatasetState(item.datasetId, "failed", {
        failedReason: message,
      });
      await this.setJobState(item.jobId, "failed", 100, {
        finishedAt: new Date(),
        error: message,
      });
    }
  }

  private async setJobState(
    jobId: string,
    status: ImportJobStatus,
    progressPercent: number,
    patch: Partial<Pick<ImportJobEntity, "startedAt" | "finishedAt" | "error">> = {},
  ): Promise<void> {
    await this.importJobRepository.update(
      { id: jobId },
      {
        status,
        progressPercent,
        ...patch,
      },
    );
  }

  private async setDatasetState(
    datasetId: string,
    status: DatasetStatus,
    patch: Partial<Pick<DatasetEntity, "failedReason">> = {},
  ): Promise<void> {
    await this.datasetRepository.update(
      { id: datasetId },
      {
        status,
        ...patch,
      },
    );
  }
}
