import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import type { DatasetStatus } from "./status";
import { ImportJobEntity } from "../../import-jobs/entities/import-job.entity";
import { LessonEntity } from "./lesson.entity";
import { TaskEntity } from "./task.entity";
import { UnitEntity } from "./unit.entity";

export type DatasetParseError = {
  type: string;
  code: string;
  message: string;
  row: number | null;
};

@Entity("datasets")
export class DatasetEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "original_file_name", type: "text" })
  originalFileName!: string;

  @Column({ type: "varchar", length: 24, default: "queued" })
  status!: DatasetStatus;

  @Column({ name: "row_count", type: "int", default: 0 })
  rowCount!: number;

  @Column({ name: "unit_count", type: "int", default: 0 })
  unitCount!: number;

  @Column({ name: "lesson_count", type: "int", default: 0 })
  lessonCount!: number;

  @Column({ name: "task_count", type: "int", default: 0 })
  taskCount!: number;

  @Column({ name: "parse_error_count", type: "int", default: 0 })
  parseErrorCount!: number;

  @Column({ name: "parse_errors", type: "jsonb", default: () => "'[]'::jsonb" })
  parseErrors!: DatasetParseError[];

  @Column({ name: "failed_reason", type: "text", nullable: true })
  failedReason!: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;

  @OneToMany(() => UnitEntity, (unit) => unit.dataset)
  units!: UnitEntity[];

  @OneToMany(() => LessonEntity, (lesson) => lesson.dataset)
  lessons!: LessonEntity[];

  @OneToMany(() => TaskEntity, (task) => task.dataset)
  tasks!: TaskEntity[];

  @OneToMany(() => ImportJobEntity, (job) => job.dataset)
  importJobs!: ImportJobEntity[];
}
