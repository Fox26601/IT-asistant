/**
 * Owner reply templates for AI escalations.
 * TODO(HF): replace local library with GET/POST /api/owner/ai/templates when shipped.
 */
export type AiTemplate = {
  id: string;
  title: string;
  body: string;
  scope: "all" | "booking" | "customs" | "sales_agent";
  favorite?: boolean;
};

export const DEFAULT_AI_TEMPLATES: readonly AiTemplate[] = [
  {
    id: "need_order",
    title: "Нужен номер заказа",
    body: "Пожалуйста, пришлите номер заказа ({{order_ref}}), чтобы я мог проверить статус.",
    scope: "all",
    favorite: true,
  },
  {
    id: "checking_access",
    title: "Проверяю доступ",
    body: "Проверяю доступ — отвечу в течение часа. Symbolic Pleasures team",
    scope: "all",
    favorite: true,
  },
  {
    id: "no_refund",
    title: "Без возвратов",
    body: "По политике возвратов {{site_name}} — без refund. Помогу с доступом или заменой, если это возможно.",
    scope: "all",
    favorite: true,
  },
  {
    id: "handoff_notice",
    title: "Подключаю оператора",
    body: "Подключаю оператора — ответим вручную в этом чате.",
    scope: "all",
  },
];

export function listTemplates(scope?: string): AiTemplate[] {
  if (!scope || scope === "all") return [...DEFAULT_AI_TEMPLATES];
  return DEFAULT_AI_TEMPLATES.filter((t) => t.scope === "all" || t.scope === scope);
}

export function fillTemplate(
  body: string,
  vars: Record<string, string>
): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? `{{${key}}}`);
}

export function formatTemplatesCard(templates: AiTemplate[]): string {
  const lines = ["📎 Шаблоны ответов", `Всего: ${templates.length}`];
  for (const t of templates.slice(0, 12)) {
    lines.push(`• ${t.favorite ? "⭐ " : ""}${t.title}`);
  }
  lines.push("", "Нажми шаблон на карточке эскалации, чтобы вставить в правку.");
  return lines.join("\n");
}
