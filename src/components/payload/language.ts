import { getLocation } from "jsonc-parser";
import {
  CompletionItemKind, getLanguageService, TextDocument, type JSONSchema,
} from "vscode-json-languageservice";

export interface Request {
  text: string;
  definition: string;
  position?: number;
}
export interface Suggestion {
  label: string;
  detail?: string;
  info?: string;
  property?: boolean;
  template: string;
}
export interface Result {
  from?: number;
  to?: number;
  suggestions?: Suggestion[];
  problems?: { from: number; to: number; message: string }[];
  warning?: string;
}

// Pulsar also registers JSON topics using an Avro record definition.
function avroSchema(root: unknown): JSONSchema {
  const definitions: Record<string, JSONSchema> = Object.create(null);
  const types: Record<string, string> = {
    int: "integer", long: "integer", double: "number", float: "number",
    bytes: "string", fixed: "string", string: "string", boolean: "boolean", null: "null",
  };
  function convert(spec: unknown): JSONSchema {
    if (Array.isArray(spec)) return { anyOf: spec.map(convert) };
    if (typeof spec === "string") {
      return Object.hasOwn(types, spec) ? { type: types[spec] } : { $ref: "#/definitions/" + spec };
    }
    if (!spec || typeof spec !== "object") throw new Error("Invalid Avro type");
    const { type, name, fields, symbols, items, values } = spec as Record<string, unknown>;
    if (type === "array") return { type, items: convert(items) };
    if (type === "map") return { type: "object", additionalProperties: convert(values) };
    if (type === "enum" && Array.isArray(symbols)) {
      const result = { type: "string", enum: symbols };
      if (typeof name === "string") definitions[name] = result;
      return result;
    }
    if (type !== "record") return convert(type);
    if (!Array.isArray(fields)) throw new Error("Invalid Avro record");
    const properties: Record<string, JSONSchema> = Object.create(null);
    for (const field of fields) {
      properties[field.name] = { ...convert(field.type), description: field.doc, default: field.default };
    }
    const result = { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
    if (typeof name === "string") definitions[name] = result;
    return result;
  }
  return { ...convert(root), definitions };
}

function annotate(schema: JSONSchema) {
  for (const [name, field] of Object.entries(schema.properties ?? {})) {
    if (!field || typeof field !== "object") continue;
    const type = field.enum ? "enum" : field.type ?? (field.properties ? "object" : undefined);
    const required = Array.isArray(schema.required) && schema.required.includes(name);
    field.completionDetail = [required && "required", type].filter(Boolean).join(" · ");
    annotate(field);
  }
  const children = [
    schema.items, schema.additionalProperties, schema.anyOf, schema.oneOf, schema.allOf,
    Object.values(schema.definitions ?? {}), Object.values(schema.$defs ?? {}),
  ];
  for (const child of children.flat()) {
    if (child && typeof child === "object") annotate(child);
  }
}

function parseSchema(raw: string): JSONSchema {
  const value = JSON.parse(raw);
  if (typeof value === "boolean") return value ? {} : { not: {} };
  if (!value || Array.isArray(value) || typeof value !== "object") throw new Error("Expected a schema");
  const schema = value.type === "record" ? avroSchema(value) : value;
  annotate(schema);
  return schema;
}

export async function analyze({ text, definition, position }: Request): Promise<Result> {
  const service = getLanguageService({}); // Never register a network schema loader.
  let schema: JSONSchema | undefined;
  let warning: string | undefined;
  if (definition.trim()) {
    try {
      schema = parseSchema(definition);
    } catch {
      warning = "Check the schema. Only JSON syntax is being checked.";
    }
  }
  service.configure({
    validate: true,
    schemas: schema ? [{ uri: "file:///topic.schema.json", fileMatch: ["*"], schema }] : [],
  });
  const doc = TextDocument.create("file:///payload.json", "json", 1, text);
  const parsed = service.parseJSONDocument(doc);
  if (position === undefined) {
    const errors = text.trim() ? await service.doValidation(doc, parsed, {
      comments: "error", trailingCommas: "error", schemaValidation: "error",
    }) : [];
    return { warning, problems: errors.slice(0, 100).map(({ range, message }) => ({
      from: doc.offsetAt(range.start), to: doc.offsetAt(range.end), message: typeof message === "string" ? message : message.value,
    })) };
  }

  const list = await service.doComplete(doc, doc.positionAt(position), parsed);
  const edit = list?.items[0]?.textEdit;
  const range = edit && "range" in edit ? edit.range : undefined;
  let from = range ? doc.offsetAt(range.start) : position;
  let to = range ? doc.offsetAt(range.end) : position;
  const suggestions: Suggestion[] = [];
  for (const item of list?.items ?? []) {
    if (!item.insertText || (!schema && item.label === "$schema")) continue;
    const property = item.kind === CompletionItemKind.Property;
    // Unions and inferred sibling keys can arrive as bare names with no value snippet.
    const bare = property && /^"(?:[^"\\]|\\.)*"$/.test(item.insertText);
    const addValue = bare && !text.slice(to).trimStart().startsWith(":");
    suggestions.push({
      label: item.label, detail: item.detail, property,
      template: addValue ? item.insertText + ": $1" : item.insertText,
      info: typeof item.documentation === "string" ? item.documentation : item.documentation?.value,
    });
  }

  if (!schema) {
    const location = getLocation(text, position);
    if (!range) {
      const node = parsed.getNodeFromOffset(position, true);
      if (node && node.type !== "array" && node.type !== "object" && node.type !== "property") {
        from = node.offset;
        to = from + node.length;
      } else {
        from -= text.slice(0, position).match(/[a-z]+$/i)?.[0].length ?? 0;
      }
    }
    if (location.isAtPropertyKey) {
      if (text.slice(to).trimStart()[0] !== ":") {
        suggestions.push({ label: "key", detail: "New property", property: true, template: '"${1:key}": ' });
      }
    } else {
      for (const template of ["{$1}", "[$1]", '"$1"', "true", "false", "null", "${1:0}"]) {
        if (!suggestions.some(item => item.template === template)) {
          suggestions.push({ label: template.replace("$1", "").replace("${1:0}", "0"), template });
        }
      }
    }
  }
  const prefix = text.slice(from, position).replace(/^"/, "").toLowerCase();
  const matches = suggestions.filter(item => item.label.replace(/^"/, "").toLowerCase().includes(prefix));
  matches.sort((a, b) => Number(!!b.detail?.startsWith("required")) - Number(!!a.detail?.startsWith("required")));
  return { from, to, suggestions: matches.slice(0, 150) };
}
