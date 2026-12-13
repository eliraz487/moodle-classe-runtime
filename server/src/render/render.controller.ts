import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { ClasseLibrary3RenderService } from "./classe-library-3-render.service";
import type { RenderBody } from "./dto/render-request.dto";
import { MoodleQuestionSyncService } from "./moodle-question-sync.service";
import { RenderService } from "./render.service";
import { TemplateMbzService } from "./template-mbz.service";

@Controller()
export class RenderController {
  constructor(
    @Inject(RenderService) private readonly renderService: RenderService,
    @Inject(ClasseLibrary3RenderService)
    private readonly classeLibrary3RenderService: ClasseLibrary3RenderService,
    @Inject(MoodleQuestionSyncService)
    private readonly moodleQuestionSyncService: MoodleQuestionSyncService,
    @Inject(TemplateMbzService)
    private readonly templateMbzService: TemplateMbzService,
  ) {}

  @Post("render")
  @HttpCode(HttpStatus.OK)
  @Header("Content-Type", "text/xml; charset=utf-8")
  async renderModuleXml(
    @Body() body: RenderBody,
    @Query("category") category?: string,
  ): Promise<string> {
    console.log("Render request received. Category:", category);
    if (this.classeLibrary3RenderService.shouldHandle(body)) {
      return this.classeLibrary3RenderService.renderModuleXml(body, category);
    }

    return this.renderService.renderModuleXml(body, category);
  }

  @Post(["renderSplitScreen", "rendersplitScreen"])
  @HttpCode(HttpStatus.OK)
  @Header("Content-Type", "text/xml; charset=utf-8")
  async renderSplitScreenXml(@Body() body: RenderBody): Promise<string> {
    if (this.classeLibrary3RenderService.shouldHandle(body)) {
      return this.classeLibrary3RenderService.renderSplitScreenXml(body);
    }

    return this.renderService.renderSplitScreenXml(body);
  }

  @Post("render/classe-library-3-artifacts")
  @HttpCode(HttpStatus.OK)
  async renderClasseLibrary3Artifacts(
    @Body() body: RenderBody,
    @Query("category") category?: string,
  ): Promise<{ moduleXml: string; splitXml: string }> {
    if (!this.classeLibrary3RenderService.shouldHandle(body)) {
      throw new BadRequestException("This endpoint only supports classe-library-3 payloads");
    }

    return this.classeLibrary3RenderService.renderLessonArtifacts(body, category);
  }
  @Post("render/moodle-sync-questions")
  @HttpCode(HttpStatus.OK)
  async syncMoodleQuestions(
    @Body()
    body: {
      editUrl?: string;
      moduleXml?: string;
      categoryValue?: string;
      clearExisting?: boolean;
      cookieHeader?: string;
      normalizePageNumbers?: boolean;
      relaxedMatching?: boolean;
      respectPageNumbers?: boolean;
      skipQuestionBankMove?: boolean;
    },
  ) {
    if (!body.editUrl?.trim()) {
      throw new BadRequestException("Missing worksheet edit URL");
    }

    if (!body.moduleXml?.trim()) {
      throw new BadRequestException("Missing moduleXml payload");
    }

    try {
      return await this.moodleQuestionSyncService.syncQuestions({
        editUrl: body.editUrl.trim(),
        moduleXml: body.moduleXml,
        categoryValue: body.categoryValue,
        clearExisting: body.clearExisting,
        cookieHeader: body.cookieHeader,
        normalizePageNumbers: body.normalizePageNumbers,
        relaxedMatching: body.relaxedMatching,
        respectPageNumbers: body.respectPageNumbers,
        skipQuestionBankMove: body.skipQuestionBankMove,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to sync questions to Moodle";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-questions")
  @HttpCode(HttpStatus.OK)
  async listMoodleWorksheetQuestions(
    @Body()
    body: {
      cookieHeader?: string;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.listQuestions({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to list worksheet questions";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-questions/delete")
  @HttpCode(HttpStatus.OK)
  async deleteMoodleWorksheetQuestions(
    @Body()
    body: {
      cookieHeader?: string;
      deleteAll?: boolean;
      removeIndices?: number[];
      slotIds?: number[];
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.deleteQuestions({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        deleteAll: body.deleteAll,
        removeIndices: body.removeIndices,
        slotIds: body.slotIds,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to delete worksheet questions";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-questions/create")
  @HttpCode(HttpStatus.OK)
  async createMoodleWorksheetQuestion(
    @Body()
    body: {
      addonPage?: number;
      cookieHeader?: string;
      defaultMark?: number;
      fieldValues?: Record<string, boolean | number | string | null>;
      questionName?: string;
      questionText?: string;
      questionType?: string;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }
    if (!body.questionType?.trim()) {
      throw new BadRequestException("Missing question type");
    }
    if (!body.questionName?.trim()) {
      throw new BadRequestException("Missing question name");
    }

    try {
      return await this.moodleQuestionSyncService.createQuestion({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        addonPage: body.addonPage,
        questionType: body.questionType.trim(),
        questionName: body.questionName.trim(),
        questionText: body.questionText,
        defaultMark: body.defaultMark,
        fieldValues: body.fieldValues,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create worksheet question";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-questions/add-random")
  @HttpCode(HttpStatus.OK)
  async addMoodleWorksheetRandomQuestionSlot(
    @Body()
    body: {
      cookieHeader?: string;
      randomCount?: number;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.addRandomQuestionSlot({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        randomCount: body.randomCount,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to add worksheet random question";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-content-pages")
  @HttpCode(HttpStatus.OK)
  async listMoodleWorksheetContentPages(
    @Body()
    body: {
      cookieHeader?: string;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.listContentPages({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to list worksheet content pages";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-content-pages/delete")
  @HttpCode(HttpStatus.OK)
  async deleteMoodleWorksheetContentPages(
    @Body()
    body: {
      contentIds?: number[];
      cookieHeader?: string;
      deleteAll?: boolean;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.deleteContentPages({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        deleteAll: body.deleteAll,
        contentIds: body.contentIds,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to delete worksheet content pages";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-content-pages/create")
  @HttpCode(HttpStatus.OK)
  async createMoodleWorksheetContentPage(
    @Body()
    body: {
      contentHtml?: string;
      contentName?: string;
      contentType?: string;
      cookieHeader?: string;
      pageNumber?: number;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }
    if (!body.contentName?.trim()) {
      throw new BadRequestException("Missing content name");
    }

    try {
      return await this.moodleQuestionSyncService.createContentPage({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        contentName: body.contentName.trim(),
        contentHtml: body.contentHtml ?? "",
        contentType: body.contentType,
        pageNumber: body.pageNumber,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create worksheet content page";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet-content-pages/replace")
  @HttpCode(HttpStatus.OK)
  async replaceMoodleWorksheetContentPages(
    @Body()
    body: {
      contentPages?: Array<{
        contentHtml?: string;
        contentName?: string;
        contentType?: string;
        pageNumber?: number;
      }>;
      cookieHeader?: string;
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }
    if (!Array.isArray(body.contentPages) || body.contentPages.length === 0) {
      throw new BadRequestException("Missing content pages");
    }

    try {
      return await this.moodleQuestionSyncService.replaceContentPages({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        contentPages: body.contentPages.map((contentPage) => ({
          contentName: contentPage.contentName ?? "",
          contentHtml: contentPage.contentHtml ?? "",
          contentType: contentPage.contentType,
          pageNumber: contentPage.pageNumber,
        })),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to replace worksheet content pages";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet/examiner-instructions")
  @HttpCode(HttpStatus.OK)
  async updateMoodleWorksheetExaminerInstructions(
    @Body()
    body: {
      cookieHeader?: string;
      worksheetExaminerInstructions?: {
        cluster?: string | null;
        genre?: string | null;
        lessonModeKey?: string | null;
        lessonModeName?: string | null;
        lessonType?: string | null;
        numbering?: string | null;
        pair?: string | null;
        profile?: string | null;
        sectionKind?: string | null;
        unitImageUrl?: string | null;
        unitName?: string | null;
        workTitle?: string | null;
      };
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.updateExaminerInstructions({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        worksheetExaminerInstructions: body.worksheetExaminerInstructions,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to update worksheet examiner instructions";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-page-content")
  @HttpCode(HttpStatus.OK)
  async updateMoodlePageContent(
    @Body()
    body: {
      cookieHeader?: string;
      pageAutomationMeta?: {
        cluster?: string | null;
        genre?: string | null;
        lessonModeKey?: string | null;
        lessonModeName?: string | null;
        lessonType?: string | null;
        numbering?: string | null;
        pair?: string | null;
        profile?: string | null;
        sectionKind?: string | null;
        unitImageUrl?: string | null;
        unitName?: string | null;
        workTitle?: string | null;
      };
      pageContentHtml?: string;
      pageName?: string;
      pageUrl?: string;
    },
  ) {
    if (!body.pageUrl?.trim()) {
      throw new BadRequestException("Missing page URL");
    }

    try {
      return await this.moodleQuestionSyncService.updatePageContent({
        pageUrl: body.pageUrl.trim(),
        cookieHeader: body.cookieHeader,
        pageAutomationMeta: body.pageAutomationMeta,
        pageContentHtml: body.pageContentHtml ?? "",
        pageName: body.pageName,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to update Moodle page content";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-label-content")
  @HttpCode(HttpStatus.OK)
  async updateMoodleLabelContent(
    @Body()
    body: {
      cookieHeader?: string;
      labelAutomationMeta?: {
        cluster?: string | null;
        genre?: string | null;
        lessonModeKey?: string | null;
        lessonModeName?: string | null;
        lessonType?: string | null;
        numbering?: string | null;
        pair?: string | null;
        profile?: string | null;
        sectionKind?: string | null;
        unitImageUrl?: string | null;
        unitName?: string | null;
        workTitle?: string | null;
      };
      labelContentHtml?: string;
      labelName?: string;
      labelUrl?: string;
    },
  ) {
    if (!body.labelUrl?.trim()) {
      throw new BadRequestException("Missing label URL");
    }

    try {
      return await this.moodleQuestionSyncService.updateLabelContent({
        labelUrl: body.labelUrl.trim(),
        cookieHeader: body.cookieHeader,
        labelAutomationMeta: body.labelAutomationMeta,
        labelContentHtml: body.labelContentHtml,
        labelName: body.labelName,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to update Moodle label content";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-topic/create")
  @HttpCode(HttpStatus.OK)
  async createMoodleTopic(
    @Body()
    body: {
      clusterUrl?: string;
      cookieHeader?: string;
      topicName?: string;
      topicSummaryHtml?: string;
    },
  ) {
    if (!body.clusterUrl?.trim()) {
      throw new BadRequestException("Missing cluster URL");
    }
    if (!body.topicName?.trim()) {
      throw new BadRequestException("Missing topic name");
    }

    try {
      return await this.moodleQuestionSyncService.createTopic({
        clusterUrl: body.clusterUrl.trim(),
        cookieHeader: body.cookieHeader,
        topicName: body.topicName.trim(),
        topicSummaryHtml: body.topicSummaryHtml,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create Moodle topic";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-topic/resolve")
  @HttpCode(HttpStatus.OK)
  async resolveMoodleTopic(
    @Body()
    body: {
      cookieHeader?: string;
      topicUrl?: string;
    },
  ) {
    if (!body.topicUrl?.trim()) {
      throw new BadRequestException("Missing topic URL");
    }

    try {
      return await this.moodleQuestionSyncService.resolveTopic({
        cookieHeader: body.cookieHeader,
        topicUrl: body.topicUrl.trim(),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to resolve Moodle topic";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet/create-from-template")
  @HttpCode(HttpStatus.OK)
  async createMoodleWorksheetFromTemplate(
    @Body()
    body: {
      cookieHeader?: string;
      createWorksheetUrl?: string;
      sourceWorksheetUrl?: string;
      worksheetExaminerInstructions?: {
        cluster?: string | null;
        genre?: string | null;
        lessonModeKey?: string | null;
        lessonModeName?: string | null;
        lessonType?: string | null;
        numbering?: string | null;
        pair?: string | null;
        sectionKind?: string | null;
        unitImageUrl?: string | null;
        unitName?: string | null;
        workTitle?: string | null;
      };
      worksheetName?: string;
    },
  ) {
    if (!body.createWorksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet create URL");
    }

    try {
      return await this.moodleQuestionSyncService.createWorksheetFromTemplate({
        createWorksheetUrl: body.createWorksheetUrl.trim(),
        sourceWorksheetUrl: body.sourceWorksheetUrl?.trim(),
        worksheetExaminerInstructions: body.worksheetExaminerInstructions,
        worksheetName: body.worksheetName,
        cookieHeader: body.cookieHeader,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create worksheet from template";
      throw new BadRequestException(message);
    }
  }

  @Post("render/moodle-worksheet/full-sync")
  @HttpCode(HttpStatus.OK)
  async syncMoodleWorksheet(
    @Body()
    body: {
      categoryValue?: string;
      contentPages?: Array<{
        contentHtml?: string;
        contentName?: string;
        contentType?: string;
        pageNumber?: number;
      }>;
      cookieHeader?: string;
      moduleXml?: string;
      prepareExternalActivities?: boolean;
      relaxedMatching?: boolean;
      respectPageNumbers?: boolean;
      skipWorksheetSettingsUpdate?: boolean;
      templateWorksheetUrl?: string;
      worksheetExaminerInstructions?: {
        cluster?: string | null;
        genre?: string | null;
        lessonModeKey?: string | null;
        lessonModeName?: string | null;
        lessonType?: string | null;
        numbering?: string | null;
        pair?: string | null;
        sectionKind?: string | null;
        unitImageUrl?: string | null;
        unitName?: string | null;
        workTitle?: string | null;
      };
      worksheetUrl?: string;
    },
  ) {
    if (!body.worksheetUrl?.trim()) {
      throw new BadRequestException("Missing worksheet URL");
    }

    try {
      return await this.moodleQuestionSyncService.syncWorksheet({
        worksheetUrl: body.worksheetUrl.trim(),
        cookieHeader: body.cookieHeader,
        moduleXml: body.moduleXml,
        contentPages: body.contentPages?.map((contentPage) => ({
          contentHtml: contentPage.contentHtml ?? "",
          contentName: contentPage.contentName?.trim() ?? "",
          contentType: contentPage.contentType,
          pageNumber: contentPage.pageNumber,
        })),
        categoryValue: body.categoryValue,
        prepareExternalActivities: body.prepareExternalActivities,
        relaxedMatching: body.relaxedMatching,
        respectPageNumbers: body.respectPageNumbers,
        skipWorksheetSettingsUpdate: body.skipWorksheetSettingsUpdate,
        templateWorksheetUrl: body.templateWorksheetUrl?.trim(),
        worksheetExaminerInstructions: body.worksheetExaminerInstructions,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fully sync worksheet";
      throw new BadRequestException(message);
    }
  }

  @Post("render/template-mbz")
  @HttpCode(HttpStatus.OK)
  @Header("Access-Control-Expose-Headers", "Content-Disposition, X-Mbz-Mode, X-Mbz-Warnings")
  @UseInterceptors(
    FileInterceptor("template", {
      limits: {
        fileSize: 20 * 1024 * 1024,
      },
    }),
  )
  async renderTemplateMbz(
    @UploadedFile() templateFile: Express.Multer.File | undefined,
    @Body()
    body: {
      moduleXml?: string;
      splitXml?: string;
      title?: string;
      category?: string;
    },
    @Res() response: Response,
  ): Promise<void> {
    if (!templateFile) {
      throw new BadRequestException("Missing template MBZ file");
    }

    let result: Awaited<ReturnType<TemplateMbzService["buildFromTemplate"]>>;
    try {
      result = await this.templateMbzService.buildFromTemplate({
        templateBuffer: templateFile.buffer,
        templateOriginalName: templateFile.originalname,
        moduleXml: body.moduleXml,
        splitXml: body.splitXml,
        title: body.title,
        category: body.category,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to build template MBZ";
      throw new BadRequestException(message);
    }

    response.setHeader("Content-Type", "application/gzip");
    response.setHeader("Content-Disposition", `attachment; filename="${result.fileName}"`);
    response.setHeader("Content-Length", String(result.buffer.length));
    response.setHeader("X-Mbz-Mode", result.mode);
    response.setHeader(
      "X-Mbz-Warnings",
      encodeURIComponent(JSON.stringify(result.warnings)),
    );

    response.status(HttpStatus.OK).send(result.buffer);
  }
}

