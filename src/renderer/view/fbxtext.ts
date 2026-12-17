const BINARY_MARK = 'Kaydara FBX Binary';

/**
 * three reads text FBX files by indentation, but some exporters get it wrong. Kenney's, for
 * one, puts a closing brace a tab too deep, which hides everything after it. This indents
 * each line by how many braces are open instead. Binary files pass through untouched.
 */
export function fixFbxIndentation(data: ArrayBuffer): ArrayBuffer {
  const mark = new TextDecoder('latin1').decode(new Uint8Array(data, 0, Math.min(data.byteLength, BINARY_MARK.length)));
  return mark === BINARY_MARK ? data : (new TextEncoder().encode(indentByBraces(new TextDecoder().decode(data))).buffer as ArrayBuffer);
}

export function indentByBraces(text: string): string {
  let depth = 0;
  return text
    .split(/[\r\n]+/)
    .map((raw) => {
      const line = raw.trim();
      if (line.startsWith(';')) return line;
      if (line.startsWith('}')) depth = Math.max(0, depth - 1);
      const result = '\t'.repeat(depth) + line;
      if (line.endsWith('{')) depth++;
      return result;
    })
    .join('\n');
}
