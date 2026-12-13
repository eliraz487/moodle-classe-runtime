import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { CsvDatasetService } from "./csv-dataset.service";

type TaskPayloadBody = {
  taskIds?: string[];
  useClasseLive?: boolean;
  classeUsername?: string;
  classePassword?: string;
  lessonId?: string;
};

@Controller("datasets")
export class CsvDatasetController {
  constructor(
    @Inject(CsvDatasetService)
    private readonly csvDatasetService: CsvDatasetService,
  ) {}

  @Get()
  listDatasets() {
    return this.csvDatasetService.listDatasets();
  }

  @Get(":datasetId/status")
  getDatasetStatus(@Param("datasetId") datasetId: string) {
    return this.csvDatasetService.getDatasetStatus(datasetId);
  }

  @Delete(":datasetId")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteDataset(@Param("datasetId") datasetId: string): Promise<void> {
    await this.csvDatasetService.deleteDataset(datasetId);
  }

  @Get(":datasetId/units")
  listUnits(
    @Param("datasetId") datasetId: string,
    @Query("externalUnitId") externalUnitId?: string,
  ) {
    return this.csvDatasetService.listUnits(datasetId, externalUnitId);
  }

  @Get(":datasetId/units/:unitId/lessons")
  listLessons(
    @Param("datasetId") datasetId: string,
    @Param("unitId") unitId: string,
  ) {
    return this.csvDatasetService.listLessons(datasetId, unitId);
  }

  @Get(":datasetId/lessons/:lessonId")
  getLesson(
    @Param("datasetId") datasetId: string,
    @Param("lessonId") lessonId: string,
  ) {
    return this.csvDatasetService.getLesson(datasetId, lessonId);
  }

  @Get(":datasetId/lessons/:lessonId/tasks")
  listTasks(
    @Param("datasetId") datasetId: string,
    @Param("lessonId") lessonId: string,
  ) {
    return this.csvDatasetService.listTasks(datasetId, lessonId);
  }

  @Post(":datasetId/tasks/payloads")
  getTaskPayloads(
    @Param("datasetId") datasetId: string,
    @Body() body: TaskPayloadBody,
  ) {
    return this.csvDatasetService.getTaskPayloads(datasetId, body.taskIds ?? [], {
      useClasseLive: body.useClasseLive,
      classeUsername: body.classeUsername,
      classePassword: body.classePassword,
      lessonId: body.lessonId,
    });
  }
}
