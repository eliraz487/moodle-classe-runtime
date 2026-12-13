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
import { LessonEntity } from "./lesson.entity";

@Entity("units")
@Index(["datasetId", "externalUnitId"], { unique: true })
export class UnitEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "dataset_id", type: "uuid" })
  datasetId!: string;

  @ManyToOne(() => DatasetEntity, (dataset) => dataset.units, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "dataset_id" })
  dataset!: DatasetEntity;

  @Column({ name: "external_unit_id", type: "text" })
  externalUnitId!: string;

  @Column({ type: "text" })
  name!: string;

  @Column({ name: "image_url", type: "text", nullable: true })
  imageUrl!: string | null;

  @Column({ type: "text", nullable: true })
  genre!: string | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  raw!: Record<string, unknown>;

  @OneToMany(() => LessonEntity, (lesson) => lesson.unit)
  lessons!: LessonEntity[];
}
