import { Controller, Get, Inject, Param } from "@nestjs/common";
import { ImportJobsService } from "./import-jobs.service";

@Controller("import-jobs")
export class ImportJobsController {
  constructor(
    @Inject(ImportJobsService)
    private readonly importJobsService: ImportJobsService,
  ) {}

  @Get(":jobId")
  getJob(@Param("jobId") jobId: string) {
    return this.importJobsService.getJobById(jobId);
  }
}

