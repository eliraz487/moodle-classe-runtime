import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { DatasetEntity } from "./dataset.entity";
import { LessonEntity } from "./lesson.entity";

@Entity("tasks")
@Index(["datasetId", "lessonId", "externalTaskId"], { unique: true })
export class TaskEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "dataset_id", type: "uuid" })
  datasetId!: string;

  @ManyToOne(() => DatasetEntity, (dataset) => dataset.tasks, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "dataset_id" })
  dataset!: DatasetEntity;

  @Column({ name: "lesson_id", type: "uuid" })
  lessonId!: string;

  @ManyToOne(() => LessonEntity, (lesson) => lesson.tasks, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "lesson_id" })
  lesson!: LessonEntity;

  @Column({ name: "external_task_id", type: "text" })
  externalTaskId!: string;

  @Column({ name: "index", type: "int" })
  index!: number;

  @Column({ type: "text" })
  title!: string;

  @Column({ name: "task_type", type: "text" })
  taskType!: string;

  @Column({
    name: "widget_types",
    type: "text",
    array: true,
    default: () => "ARRAY[]::text[]",
  })
  widgetTypes!: string[];

  @Column({ name: "payload_item_count", type: "int", default: 0 })
  payloadItemCount!: number;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  payload!: Record<string, unknown>;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  raw!: Record<string, unknown>;
}

