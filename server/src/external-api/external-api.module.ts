import { Module } from "@nestjs/common";
import { ExternalApiProxyController } from "./external-api-proxy.controller";
import { ExternalApiProxyService } from "./external-api-proxy.service";

@Module({
  controllers: [ExternalApiProxyController],
  providers: [ExternalApiProxyService],
})
export class ExternalApiModule {}
