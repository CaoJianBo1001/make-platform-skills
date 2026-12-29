// Read literal node invocations only. This is not a shell interpreter. Do not
// evaluate document text or use it to select a probe executable.
function invocation(line) {
  const tokens = [];
  const word = /[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"';&|`]+))(?=[ \t]|$)/y;
  word.lastIndex = 4;
  if (!line.startsWith('node')) return;
  while (word.lastIndex < line.length) {
    if (/^[ \t]+#/.test(line.slice(word.lastIndex))) break;
    const part = word.exec(line);
    if (!part) return;
    tokens.push({ value: part[1] ?? part[2] ?? part[3], quoted: part[3] === undefined });
  }
  if (tokens.length) return { line, args: tokens.map((t) => t.value), quoted: tokens.map((t) => t.quoted) };
}

function entries(code) {
  const result = [];
  const lines = code
    .replace(/\\\n/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  for (const line of lines) {
    const command = invocation(line);
    if (command) result.push({ ...command, standalone: lines.length === 1 });
  }
  return result;
}

export function documentedNodeCommands(document) {
  const result = [];
  let fence;
  for (const line of document
    .replaceAll('\r\n', '\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/);
    if (fence) {
      if (marker && marker[1].startsWith(fence.mark) && !marker[2].trim()) {
        if (fence.shell) result.push(...entries(fence.lines.join('\n')));
        fence = undefined;
      } else fence.lines.push(line);
    } else if (marker) {
      fence = { mark: marker[1], shell: /^(?:bash|sh|shell)$/i.test(marker[2].trim()), lines: [] };
    } else {
      for (const [, sample] of line.matchAll(/(?<!`)`([^`]+)`(?!`)/g)) result.push(...entries(sample));
    }
  }
  return result;
}
