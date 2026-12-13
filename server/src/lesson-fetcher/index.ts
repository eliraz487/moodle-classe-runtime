import { createClient } from "./lib/client";

async function main() {
  const lessonId = Number(process.argv[2]);
  if (!lessonId || Number.isNaN(lessonId)) {
    console.error("Usage: node dist/lesson-fetcher/index.js <lessonId>");
    process.exit(1);
  }

  const client = createClient({
    baseUrl: process.env.CLASSE_API_BASE_URL ?? "https://www.classe.world/api",
    authToken: process.env.CLASSE_API_TOKEN,
  });

  const results = await client.fetchLessonsWithQuestions(lessonId);
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
