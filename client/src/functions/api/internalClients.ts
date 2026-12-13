import { createDatasetsApiClient } from "./datasetsApi";
import { createRenderApiClient } from "./renderApi";
import { INTERNAL_RENDER_BASE_URL } from "./internalBaseUrl";

export const datasetsApi = createDatasetsApiClient({
  baseUrl: INTERNAL_RENDER_BASE_URL,
});

export const renderApi = createRenderApiClient({
  baseUrl: INTERNAL_RENDER_BASE_URL,
});
