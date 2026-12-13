import type { ReactNode } from "react";

type LayoutProps = {
  header: ReactNode;
  explorer: ReactNode;
  workspace: ReactNode;
  preview: ReactNode;
};

export function Layout(props: LayoutProps) {
  return (
    <div className="app-shell">
      <div className="app-shell__header">{props.header}</div>
      <div className="app-shell__body">
        <aside className="app-shell__panel app-shell__panel--explorer">{props.explorer}</aside>
        <main className="app-shell__panel app-shell__panel--workspace">{props.workspace}</main>
        <aside className="app-shell__panel app-shell__panel--preview">{props.preview}</aside>
      </div>
    </div>
  );
}
