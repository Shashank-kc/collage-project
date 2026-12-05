/**
 * Ultra-fast Python Syntax Highlighter for CodeGuard AI
 * Uses a single-pass regex tokenizer to generate highlighted HTML.
 * Engineered for 60+ FPS performance even on large source files (10,000+ lines).
 */

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Master token matcher regex
const MASTER_REGEX = new RegExp(
  [
    // 1. Triple-quoted docstrings / multiline strings ("""...""" or '''...''')
    '(?<docstring>"""[\\s\\S]*?(?:"""|$)|\\\'\\\'\\\'[\\s\\S]*?(?:\\\'\\\'\\\'|$))',
    // 2. Comments (# to end of line)
    '(?<comment>#[^\\r\\n]*)',
    // 3. Single-line strings (handles f"", r"", b"", etc., and escape quotes)
    '(?<string>(?:[fFrRbBuU]{1,2})?(?:"(?:[^"\\\\\\r\\n]|\\\\.)*"|\'(?:[^\'\\\\\\r\\n]|\\\\.)*\'))',
    // 4. Decorators (@decorator_name)
    '(?<decorator>@[a-zA-Z_]\\w*(?:\\.[a-zA-Z_]\\w*)*)',
    // 5. Function definition (def function_name)
    '\\bdef\\s+(?<func_name>[a-zA-Z_]\\w*)',
    // 6. Class definition (class ClassName)
    '\\bclass\\s+(?<class_name>[a-zA-Z_]\\w*)',
    // 7. Keywords
    '\\b(?<keyword>def|class|if|elif|else|for|while|try|except|finally|with|as|return|yield|raise|break|continue|pass|assert|import|from|global|nonlocal|lambda|async|await|in|is|not|and|or)\\b',
    // 8. Builtin constants
    '\\b(?<constant>True|False|None)\\b',
    // 9. Special identifiers (self, cls)
    '\\b(?<self>self|cls)\\b',
    // 10. Built-in functions, types and exceptions
    '\\b(?<builtin>print|len|range|enumerate|zip|map|filter|sum|min|max|abs|all|any|sorted|reversed|open|isinstance|issubclass|hasattr|getattr|setattr|delattr|callable|iter|next|super|id|dir|repr|round|format|int|float|str|bool|bytes|list|dict|set|tuple|object|type|Exception|ValueError|TypeError|KeyError|IndexError|FileNotFoundError|RuntimeError|AttributeError|ZeroDivisionError|ImportError|StopIteration|TimeoutError|PermissionError|NotImplementedError)\\b',
    // 11. Numbers (hex, bin, oct, float, int with exponents)
    '\\b(?<number>0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\\d[\\d_]*(?:\\.[\\d_]+)?(?:[eE][+-]?\\d+)?)\\b',
    // 12. Punctuation and Operators
    '(?<operator>->|==|!=|<=|>=|\\+=|-=|\\*=|/=|//=|\\*\\*=|&=|\\|=|\\^=|%=|\\*\\*|//|<<|>>|[+\\-*/%&|^~=<>!])',
    '(?<punctuation>[()\\[\\]{},.:;])',
  ].join('|'),
  'g'
);

export function highlightPythonCode(code: string): string {
  if (!code) return '';

  MASTER_REGEX.lastIndex = 0;
  let lastIndex = 0;
  let result = '';
  let match: RegExpExecArray | null;

  while ((match = MASTER_REGEX.exec(code)) !== null) {
    const matchIndex = match.index;

    // Append un-highlighted text before match
    if (matchIndex > lastIndex) {
      result += escapeHtml(code.slice(lastIndex, matchIndex));
    }

    const groups = match.groups;
    if (groups) {
      if (groups.docstring) {
        result += `<span class="token-docstring">${escapeHtml(match[0])}</span>`;
      } else if (groups.comment) {
        result += `<span class="token-comment">${escapeHtml(match[0])}</span>`;
      } else if (groups.string) {
        result += `<span class="token-string">${escapeHtml(match[0])}</span>`;
      } else if (groups.decorator) {
        result += `<span class="token-decorator">${escapeHtml(match[0])}</span>`;
      } else if (groups.func_name) {
        result += `<span class="token-keyword">def</span> <span class="token-function">${escapeHtml(groups.func_name)}</span>`;
      } else if (groups.class_name) {
        result += `<span class="token-keyword">class</span> <span class="token-class">${escapeHtml(groups.class_name)}</span>`;
      } else if (groups.keyword) {
        result += `<span class="token-keyword">${escapeHtml(groups.keyword)}</span>`;
      } else if (groups.constant) {
        result += `<span class="token-constant">${escapeHtml(groups.constant)}</span>`;
      } else if (groups.self) {
        result += `<span class="token-self">${escapeHtml(groups.self)}</span>`;
      } else if (groups.builtin) {
        result += `<span class="token-builtin">${escapeHtml(groups.builtin)}</span>`;
      } else if (groups.number) {
        result += `<span class="token-number">${escapeHtml(groups.number)}</span>`;
      } else if (groups.operator) {
        result += `<span class="token-operator">${escapeHtml(groups.operator)}</span>`;
      } else if (groups.punctuation) {
        result += `<span class="token-punctuation">${escapeHtml(groups.punctuation)}</span>`;
      } else {
        result += escapeHtml(match[0]);
      }
    } else {
      result += escapeHtml(match[0]);
    }

    lastIndex = MASTER_REGEX.lastIndex;
  }

  // Append remaining text
  if (lastIndex < code.length) {
    result += escapeHtml(code.slice(lastIndex));
  }

  // Ensure trailing newline renders properly in pre tag
  if (code.endsWith('\n')) {
    result += '\n';
  }

  return result;
}

/**
 * Format Python source code:
 * - Normalizes tabs to 4 spaces
 * - Trims trailing whitespace from each line
 * - Standardizes line endings to \n
 * - Ensures single trailing newline
 */
export function formatPythonCode(source: string): string {
  if (!source) return '';
  const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const formatted = lines.map((line) => {
    // Replace leading tabs with 4 spaces
    const trimmedRight = line.replace(/[ \t]+$/, '');
    return trimmedRight.replace(/^\t+/, (match) => '    '.repeat(match.length));
  });

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

