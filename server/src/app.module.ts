import { Module } from "@nestjs/common";
import { CsvDatasetModule } from "./csv-dataset/csv-dataset.module";
import { DatabaseModule } from "./database/database.module";
import { ImportJobsModule } from "./import-jobs/import-jobs.module";
import { RenderModule } from "./render/render.module";

function isDatabaseEnabled(): boolean {
  return (process.env.ENABLE_DATABASE ?? "false").trim().toLowerCase() === "true";
}

const optionalModules = isDatabaseEnabled() ? [DatabaseModule, ImportJobsModule] : [];

@Module({
  imports: [RenderModule, CsvDatasetModule, ...optionalModules],
})
export class AppModule {}
