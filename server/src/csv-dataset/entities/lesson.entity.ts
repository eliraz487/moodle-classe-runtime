import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from "typeorm";
import { DatasetEntity } from "./dataset.entity";
import { TaskEntity } from "./task.entity";
import { UnitEntity } from "./unit.entity";

@Entity("lessons")
@Index(["datasetId", "unitId", "externalLessonId"], { unique: true })
export class LessonEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "dataset_id", type: "uuid" })
  datasetId!: string;

  @ManyToOne(() => DatasetEntity, (dataset) => dataset.lessons, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "dataset_id" })
  dataset!: DatasetEntity;

  @Column({ name: "unit_id", type: "uuid" })
  unitId!: string;

  @ManyToOne(() => UnitEntity, (unit) => unit.lessons, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "unit_id" })
  unit!: UnitEntity;

  @Column({ name: "external_lesson_id", type: "text" })
  externalLessonId!: string;

  @Column({ type: "int" })
  lid!: number;

  @Column({ type: "text" })
  name!: string;

  @Column({ name: "image_url", type: "text", nullable: true })
  imageUrl!: string | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  raw!: Record<string, unknown>;

  @OneToMany(() => TaskEntity, (task) => task.lesson)
  tasks!: TaskEntity[];
}

