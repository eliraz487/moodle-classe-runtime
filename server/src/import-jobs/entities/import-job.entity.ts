import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { DatasetEntity } from "../../csv-dataset/entities/dataset.entity";
import type { ImportJobStatus } from "../../csv-dataset/entities/status";

@Entity("import_jobs")
export class ImportJobEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "dataset_id", type: "uuid" })
  datasetId!: string;

  @ManyToOne(() => DatasetEntity, (dataset) => dataset.importJobs, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "dataset_id" })
  dataset!: DatasetEntity;

  @Column({ type: "varchar", length: 24, default: "queued" })
  status!: ImportJobStatus;

  @Column({ name: "progress_percent", type: "int", default: 0 })
  progressPercent!: number;

  @Column({ name: "error", type: "text", nullable: true })
  error!: string | null;

  @Column({ name: "started_at", type: "timestamptz", nullable: true })
  startedAt!: Date | null;

  @Column({ name: "finished_at", type: "timestamptz", nullable: true })
  finishedAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}

