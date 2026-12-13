import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { App as AntApp, ConfigProvider } from "antd";
import heIL from "antd/locale/he_IL";
import { queryClient } from "../hooks/data/queryClient";

type AppProvidersProps = {
  children: ReactNode;
};

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider
        direction="rtl"
        locale={heIL}
        theme={{
          token: {
            borderRadius: 12,
            colorPrimary: "#a31721",
            fontFamily: '"Rubik", "Segoe UI", sans-serif',
          },
        }}
      >
        <AntApp>{children}</AntApp>
      </ConfigProvider>
    </QueryClientProvider>
  );
}
