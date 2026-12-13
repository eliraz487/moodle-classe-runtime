import type { ReactNode } from "react";
import {
  AppstoreOutlined,
  DatabaseOutlined,
  HomeOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import { Breadcrumb, Button } from "antd";
import type { BreadcrumbProps } from "antd";
import { Link, useLocation } from "react-router-dom";

export type BreadcrumbItem = {
  label: string;
  to?: string;
};

type PageLayoutProps = {
  title: string;
  subtitle?: string;
  breadcrumbs: BreadcrumbItem[];
  children: ReactNode;
  actions?: ReactNode;
};

type AppNavItem = {
  key: string;
  label: string;
  to: string;
  icon: ReactNode;
  active: boolean;
};

function buildNavigation(pathname: string): AppNavItem[] {
  const datasetMatch = pathname.match(/^\/datasets\/([^/]+)/);
  const datasetId = datasetMatch?.[1];

  const items: AppNavItem[] = [
    {
      key: "home",
      label: "בית",
      to: "/datasets",
      icon: <HomeOutlined />,
      active: pathname === "/datasets",
    },
    {
      key: "datasets",
      label: "מאגרי מידע",
      to: "/datasets",
      icon: <DatabaseOutlined />,
      active: pathname.startsWith("/datasets/"),
    },
  ];

  if (datasetId) {
    items.push({
      key: "workflow",
      label: "זרימת עבודה",
      to: `/datasets/${datasetId}/units`,
      icon: <AppstoreOutlined />,
      active: pathname !== "/datasets",
    });
  }

  return items;
}

export function PageLayout(props: PageLayoutProps) {
  const location = useLocation();
  const navigationItems = buildNavigation(location.pathname);
  const breadcrumbItems: BreadcrumbProps["items"] = props.breadcrumbs.map((crumb, index) => {
    const isLast = index === props.breadcrumbs.length - 1;

    return {
      title:
        crumb.to && !isLast ? (
          <Link to={crumb.to} className="page-layout__crumb-link">
            {crumb.label}
          </Link>
        ) : (
          <span className="page-layout__crumb-current">{crumb.label}</span>
        ),
    };
  });

  return (
    <div className="page-layout-shell" dir="rtl">
      <nav className="app-nav">
        <Link to="/datasets" className="app-nav__brand">
          <span className="app-nav__brand-icon">
            <DatabaseOutlined />
          </span>
          <span className="app-nav__brand-copy">
            <strong>Classe Data Console</strong>
            <span>Live units and libraries</span>
          </span>
        </Link>

        <div className="app-nav__links">
          {navigationItems.map((item) => (
            <Link
              key={item.key}
              to={item.to}
              className={`app-nav__link${item.active ? " app-nav__link--active" : ""}`}
            >
              <span className="app-nav__link-icon">{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          ))}
        </div>

        <div className="app-nav__actions">
          <Button type="text" icon={<SettingOutlined />} className="app-nav__settings" />
        </div>
      </nav>

      <div className="page-layout">
        <header className="page-layout__header">
          <div className="page-layout__copy">
            <Breadcrumb className="page-layout__breadcrumbs" items={breadcrumbItems} />
            <h1 className="page-layout__title">{props.title}</h1>
            {props.subtitle ? <p className="page-layout__subtitle">{props.subtitle}</p> : null}
          </div>

          {props.actions ? <div className="page-layout__actions">{props.actions}</div> : null}
        </header>

        <main className="page-layout__content">{props.children}</main>
      </div>
    </div>
  );
}
