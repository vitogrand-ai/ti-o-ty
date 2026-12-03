/** В исполнитель попадает код, но не окружение, данные и настройки инструментов. */
export function allowedSource(path) {
  if (path.includes("\\") || path.split("/").some((segment) => segment === ".." || segment.startsWith(".") || ["node_modules", "uploads", "data", "dist"].includes(segment.toLowerCase()))) return false;
  if (/(^|\/)(auth\.json|credentials[^/]*|secrets[^/]*|service-account[^/]*|.*\.(env|pem|key|p12|pfx|sqlite|db|dump|log))$/i.test(path)) return false;
  if (/\.sql$/i.test(path) && !/^apps\/api\/prisma\/migrations\/[^/]+\/migration\.sql$/.test(path)) return false;
  return /^(apps\/|packages\/|docs\/help\/)/.test(path) || ["package.json", "bun.lock", "biome.json", "CLAUDE.md"].includes(path);
}
