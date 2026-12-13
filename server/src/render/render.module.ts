import { Module } from "@nestjs/common";
import { ClasseLibrary3RenderService } from "./classe-library-3-render.service";
import { MoodleQuestionSyncService } from "./moodle-question-sync.service";
import { RenderController } from "./render.controller";
import { RenderService } from "./render.service";
import { TemplateMbzService } from "./template-mbz.service";

@Module({
  controllers: [RenderController],
  providers: [
    RenderService,
    ClasseLibrary3RenderService,
    TemplateMbzService,
    MoodleQuestionSyncService,
  ],
})
export class RenderModule {}
