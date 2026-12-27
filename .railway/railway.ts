// Railway project definition (Infrastructure as Code). Preview with "railway config plan".
// railway.toml and railway.json are not read for new Railway services.
import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

export default defineRailway(() => {
  // 500 MB is the largest volume on the Free plan.
  const data = volume("netzero-data", { sizeMB: 500 });

  const web = service("netzero", {
    source: github("janisha210/netzero", { branch: "main" }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // SQLite allows one writer, and Railway volumes allow one instance.
    replicas: 1,
    volumeMounts: { "/data": data },
    env: {
      PUBLIC_DEMO: "true",
      DATABASE_URL: "sqlite:////data/netzero.db",
      LLM_PROVIDER: "groq",
      GROQ_MODEL: "openai/gpt-oss-120b",
      // Typed into the Railway dashboard by the owner. Never written here.
      GROQ_API_KEY: preserve(),
      CORS_ORIGINS: "https://${{RAILWAY_PUBLIC_DOMAIN}}",
    },
  });

  return project("NETZERO", { resources: [web, data] });
});
