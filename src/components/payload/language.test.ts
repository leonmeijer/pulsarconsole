import { describe, expect, it } from "vitest";
import { analyze } from "./language";
import { expandTemplate, formatChanges } from "./editing";

const schema = {
  type: "object", required: ["id"], additionalProperties: false,
  properties: {
    state: { enum: ["ok", "retry"] },
    id: { type: "integer", description: "Order ID" },
    items: { type: "array", items: { $ref: "#/$defs/item" } },
  },
  $defs: { item: { type: "object", properties: { available: { type: "boolean" } } } },
};

async function suggestions(marked: string, spec: unknown = schema) {
  const result = await analyze({
    text: marked.replace("|", ""), position: marked.indexOf("|"), definition: spec ? JSON.stringify(spec) : "",
  });
  return result.suggestions!;
}

describe("JSON suggestions", () => {
  it("prioritizes required keys, filters used fields and offers enum values", async () => {
    const first = (await suggestions("{|}"))[0];
    expect(first).toMatchObject({ label: "id", detail: "required · integer", info: "Order ID" });
    expect(expandTemplate(first.template)).toEqual({ insert: '"id": 0', start: 6, end: 7 });
    expect((await suggestions('{"id": 1, |}')).map(item => item.label)).toEqual(["state", "items"]);
    expect((await suggestions('{"state": "re|"}')).map(item => item.label)).toEqual(['"retry"']);
  });

  it("replaces a partially typed key including both quotes without replacing its value", async () => {
    const text = '{"st": "ok"}';
    const result = await analyze({ text, position: 4, definition: JSON.stringify(schema) });
    expect(result).toMatchObject({ from: 1, to: 5, suggestions: [{ template: '"state"' }] });
  });

  it("resolves local references inside arrays", async () => {
    expect(await suggestions('{"items":[{|}]}')).toMatchObject([{ label: "available" }]);
    expect((await suggestions('{"items":[{"available": |}]}')).map(s => s.label)).toEqual(["true", "false"]);
  });

  it("understands Avro records, arrays, nullable unions and symbols", async () => {
    const avro = { name: "Order", type: "record", fields: [
      { name: "items", type: { type: "array", items: { type: "record", name: "Item", fields: [
        { name: "status", type: ["null", { name: "Status", type: "enum", symbols: ["NEW", "DONE"] }] },
      ] } } },
    ] };
    expect(await suggestions('{"items":[{|}]}', avro)).toMatchObject([{ label: "status", template: '"status": $1' }]);
    expect((await suggestions('{"items":[{"status": |}]}', avro)).map(s => s.label).sort())
      .toEqual(['"DONE"', '"NEW"', "null"]);
  });

  it("provides literals without a schema and handles an unfinished schema", async () => {
    expect((await suggestions('[{"id": 0}, {|}]', null))[0].template).toBe('"id": $1');
    expect((await suggestions('{"flag": tr|}', null)).map(s => s.label)).toContain("true");
    const result = await analyze({ text: '{"a":1,}', definition: '{"properties":' });
    expect(result.warning).toContain("schema");
    expect(result.problems).toHaveLength(1);
  });

  it("reports duplicates and schema violations", async () => {
    const definition = JSON.stringify(schema);
    expect((await analyze({ text: '{"id":1,"id":2}', definition })).problems?.length).toBeGreaterThan(0);
    expect((await analyze({ text: '{"id":false}', definition })).problems).toMatchObject([{ from: 6, to: 11 }]);
    expect((await analyze({ text: '{"id":1}', definition })).problems).toEqual([]);
  });

  it("formats without losing duplicate keys, numeric precision or escape sequences", () => {
    let text = '{"id":9007199254740993,"id":1.230,"s":"\\u00ff"}';
    for (const change of formatChanges(text).reverse()) {
      text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    }
    expect(text).toBe('{\n  "id": 9007199254740993,\n  "id": 1.230,\n  "s": "\\u00ff"\n}');
  });
});
