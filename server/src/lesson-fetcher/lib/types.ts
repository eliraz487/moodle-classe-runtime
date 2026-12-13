export interface Lesson {
  id: number;
  index: number;
  name: string;
  lid: number;
}

export interface LessonResult<Q = unknown> {
  lesson: Lesson;
  questions: Q[];
}

export interface LessonApiItem {
  id: number;
  tasks_listing: string;
  typelesson_name: string;
  lock_answer_after_evaluation: boolean;
  skill_taxonomy_id: number | null;
  base_assessment_info: unknown | null;
  lid: number;
  external_url: string | null;
  lesson_has_catagorized_skills: boolean;
  is_editable: boolean;
  is_secure_test: boolean;
  class_name: string | null;
  enable_done_grading_for_autocheck_widgets: boolean;
  enable_done_grading_for_non_autocheck_widgets: boolean;
  cid: number | null;
  name: string;
  description: string | null;
  uidteacher: number | null;
  istemplate: number;
  activesid: number | null;
  isactive: number;
  isdelete: number;
  activedata: string;
  gradepercentage: number | null;
  computetounitgrade: number;
  maxgrade: number;
  semesterid: number | null;
  image: string | null;
  chapterid: number | null;
  index: number;
  finishlesson: number;
  startlesson: number;
  plid: number;
  publishType: number;
  isLockToAns: number;
  srclid: number;
  offset_slide: number;
  state: string;
  new_content_engine: boolean;
  typelesson: number;
  unit: number;
}
