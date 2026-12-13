import "dotenv/config";
import "reflect-metadata";
import express from "express";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

export async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  app.enableCors({
    origin: true,
  });

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: true, limit: "50mb" }));

  const port = Number(process.env.PORT ?? 3002);
  await app.listen(port);

  const logger = new Logger("Bootstrap");
  logger.log(`Server running on port ${port}`);
}

void bootstrap();
