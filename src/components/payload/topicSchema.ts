import { isAxiosError } from "axios";
import { applyEdits, format } from "jsonc-parser";

export interface TopicSchema {
  type: string;
  console_schema?: boolean;
  contract_schema?: boolean;
  version: number | null;
  definition: string | null;
  revision: string;
  ai_enabled: boolean;
}

export function composeEndpoint(tenant: string, namespace: string, topic: string) {
  return `/api/v1/tenants/${encodeURIComponent(tenant)}/namespaces/${encodeURIComponent(namespace)}/topics/${encodeURIComponent(topic)}/messages/compose`;
}

export const example = JSON.stringify({
  type: "object",
  properties: { id: { type: "integer" } },
  required: ["id"],
}, null, 2);

export function describe(error: unknown) {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) return detail.map(item => item.msg).join(" ");
    return "Could not reach the API. Check the connection and try again.";
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

export function formatSchema(value: string) {
  try {
    JSON.parse(value);
    return applyEdits(value, format(value, undefined, { tabSize: 2, insertSpaces: true, eol: "\n" }));
  } catch {
    return value;
  }
}
