import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

function toNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      host: process.env.POSTGRES_HOST ?? "localhost",
      port: toNumber(process.env.POSTGRES_PORT, 5432),
      username: process.env.POSTGRES_USER ?? "postgres",
      password: process.env.POSTGRES_PASSWORD ?? "",
      database: process.env.POSTGRES_DB ?? "learn_system",
      autoLoadEntities: true,
      synchronize: (process.env.TYPEORM_SYNCHRONIZE ?? "true") === "true",
    }),
  ],
})
export class DatabaseModule {}

