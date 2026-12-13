import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DatasetEntity } from "../csv-dataset/entities/dataset.entity";
import { LessonEntity } from "../csv-dataset/entities/lesson.entity";
import { TaskEntity } from "../csv-dataset/entities/task.entity";
import { UnitEntity } from "../csv-dataset/entities/unit.entity";
import { ImportJobEntity } from "./entities/import-job.entity";
import { ImportJobsController } from "./import-jobs.controller";
import { ImportJobsService } from "./import-jobs.service";

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DatasetEntity,
      ImportJobEntity,
      UnitEntity,
      LessonEntity,
      TaskEntity,
    ]),
  ],
  controllers: [ImportJobsController],
  providers: [ImportJobsService],
  exports: [ImportJobsService],
})
export class ImportJobsModule {}

