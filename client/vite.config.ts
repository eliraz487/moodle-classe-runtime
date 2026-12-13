import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const renderTarget = env.VITE_INTERNAL_RENDER_BASE_URL || "http://localhost:3002";
  const devServerPort = Number(env.VITE_DEV_SERVER_PORT || 5175);
  const previewPort = Number(env.VITE_PREVIEW_PORT || 4175);

  return {
    plugins: [react()],
    build: {
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes("node_modules")) return;
            if (id.includes("/tinymce/") || id.includes("/@tinymce/")) return "vendor-editor";
            if (id.includes("/react-dom/") || id.includes("/react-router") || id.includes("/node_modules/react/")) return "vendor-react";
            if (id.includes("@tanstack/react-query")) return "vendor-query";
            if (id.includes("/antd/") || id.includes("/@ant-design/")) return "vendor-antd";
            if (id.includes("/lucide-react/") || id.includes("/papaparse/") || id.includes("/dompurify/")) return "vendor-misc";
          },
        },
      },
    },
    server: {
      port: devServerPort,
      strictPort: true,
      proxy: {
        "/api": {
          target: renderTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ""),
        },
      },
    },
    preview: {
      port: previewPort,
      strictPort: true,
    },
  };
});
