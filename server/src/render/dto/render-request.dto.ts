import type { Payload } from "../../class-e-to-html/renderPayloadToHtml";

export type RenderBody =
  | Payload
  | Payload[]
    | {
      payload?: Payload | Payload[];
      payloads?: Payload[];
      datasetId?: string;
      lessonId?: string;
      lessonName?: string;
      sectionKind?: string;
      unitId?: string;
      category?: string;
      debug?: boolean;
      splitOptions?: {
        pageStartIndex?: number;
        includeAreaOne?: boolean;
      };
    };

export type SplitOptions = {
  pageStartIndex: number;
  includeAreaOne: boolean;
};
