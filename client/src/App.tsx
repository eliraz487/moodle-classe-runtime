import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Spin } from "antd";

const AutomationPage = lazy(() =>
  import("./pages/AutomationPage").then((m) => ({ default: m.AutomationPage }))
);
const DatasetsPage = lazy(() =>
  import("./pages/DatasetsPage").then((m) => ({ default: m.DatasetsPage }))
);
const LessonsPage = lazy(() =>
  import("./pages/LessonsPage").then((m) => ({ default: m.LessonsPage }))
);
const TasksPage = lazy(() =>
  import("./pages/TasksPage").then((m) => ({ default: m.TasksPage }))
);
const UnitsPage = lazy(() =>
  import("./pages/UnitsPage").then((m) => ({ default: m.UnitsPage }))
);

function NotFoundRedirect() {
  return <Navigate to="/datasets" replace />;
}

function App() {
  return (
    <BrowserRouter>
      <Suspense
        fallback={
          <div className="app-shell__loading">
            <Spin size="large" />
          </div>
        }
      >
        <Routes>
          <Route path="/" element={<Navigate to="/datasets" replace />} />
          <Route path="/datasets" element={<DatasetsPage />} />
          <Route path="/datasets/:datasetId/units" element={<UnitsPage />} />
          <Route path="/datasets/:datasetId/units/:unitId/lessons" element={<LessonsPage />} />
          <Route path="/datasets/:datasetId/lessons/:lessonId/tasks" element={<TasksPage />} />
          <Route
            path="/datasets/:datasetId/lessons/:lessonId/automation"
            element={<AutomationPage />}
          />
          <Route path="*" element={<NotFoundRedirect />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
