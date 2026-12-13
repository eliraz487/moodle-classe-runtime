import { Controller, Get, Headers, Inject, Query } from "@nestjs/common";
import { ExternalApiProxyService } from "./external-api-proxy.service";

type QueryMap = Record<string, string | string[] | undefined>;

@Controller("external-api")
export class ExternalApiProxyController {
  constructor(
    @Inject(ExternalApiProxyService)
    private readonly proxyService: ExternalApiProxyService,
  ) {}

  @Get("units")
  getUnits(
    @Headers("authorization") authorization?: string,
    @Query() query: QueryMap = {},
  ): Promise<unknown> {
    return this.proxyService.forward("/units", query, authorization);
  }

  @Get("lesson")
  getLessons(
    @Headers("authorization") authorization?: string,
    @Query() query: QueryMap = {},
  ): Promise<unknown> {
    return this.proxyService.forward("/lesson/", query, authorization);
  }

  @Get("task")
  getTasks(
    @Headers("authorization") authorization?: string,
    @Query() query: QueryMap = {},
  ): Promise<unknown> {
    return this.proxyService.forward("/task/", query, authorization);
  }
}
