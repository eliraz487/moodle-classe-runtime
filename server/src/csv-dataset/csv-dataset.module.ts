import { Module } from "@nestjs/common";
import { ClasseApiClient } from "./classe-api.client";
import { CsvDatasetController } from "./csv-dataset.controller";
import { CsvDatasetService } from "./csv-dataset.service";

@Module({
  controllers: [CsvDatasetController],
  providers: [ClasseApiClient, CsvDatasetService],
})
export class CsvDatasetModule {}
