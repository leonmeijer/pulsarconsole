import { format } from "jsonc-parser";

// Apply whitespace edits directly. Parsing and re-serializing would round 64-bit IDs.
export function formatChanges(text: string) {
  return format(text, undefined, { tabSize: 2, insertSpaces: true, eol: "\n" })
    .map(edit => ({ from: edit.offset, to: edit.offset + edit.length, insert: edit.content }));
}

// The language service uses VS Code snippets. Select its first editable value.
export function expandTemplate(template: string) {
  let insert = "";
  let start: number | undefined;
  let end = 0;
  let offset = 0;
  for (const match of template.matchAll(/\\([\\$}])|\$(?:\d+|\{\d+(?::((?:\\.|[^}])*))?\})/g)) {
    insert += template.slice(offset, match.index);
    if (match[1]) insert += match[1];
    else {
      const cursor = insert.length;
      insert += (match[2] ?? "").replace(/\\([\\$}])/g, "$1");
      if (start === undefined) {
        start = cursor;
        end = insert.length;
      }
    }
    offset = match.index + match[0].length;
  }
  insert += template.slice(offset);
  return { insert, start: start ?? insert.length, end: start === undefined ? insert.length : end };
}
