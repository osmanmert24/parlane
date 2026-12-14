// İnceleme penceresindeki hafif sözdizimi renklendirme (2026-12-04).
// Shiki/Monaco gibi ağır bir bağımlılık yok:
// diff satır satır geldiği için satır başına düzenli ifadelerle tarar, satırlar
// arası durum tutmaz — çok satırlı yorumun ortasındaki satır yalnız "*" ile
// başlıyorsa yorum sayılır; çok satırlı string/şablon yakalanmaz. Amaç okumayı
// kolaylaştırmak, derleyici kadar doğru olmak değil. Renkler globals.css
// `--color-syn-*` (üç temada ayrı).

export type TokenKind = "keyword" | "string" | "comment" | "number" | "type" | "plain";

export interface Token {
  kind: TokenKind;
  text: string;
}

export type SyntaxLang = "js" | "json" | "css" | "md" | "py" | "sh";

const EXT_LANG: Record<string, SyntaxLang> = {
  ts: "js",
  tsx: "js",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  json: "json",
  css: "css",
  scss: "css",
  md: "md",
  mdx: "md",
  py: "py",
  sh: "sh",
  bash: "sh",
  zsh: "sh",
};

export function syntaxLangOf(path: string): SyntaxLang | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return EXT_LANG[ext] ?? null;
}

interface LangSpec {
  /** Sırayla denenir; ilk eşleşen kazanır. Hepsi yapışkan (`y`). */
  rules: [TokenKind, RegExp][];
  keywords: Set<string>;
  /** Anahtar kelime olmayan bir adın tip sayılıp sayılmadığı. */
  isType?: (word: string) => boolean;
  /** Satırın tamamı yorum mu (çok satırlı yorumun devamı vb.). */
  wholeLineComment?: RegExp;
}

const words = (s: string) => new Set(s.split(" "));
const pascal = (w: string) => /^[A-Z][a-z0-9]/.test(w);

const STR_DQ: [TokenKind, RegExp] = ["string", /"(?:[^"\\]|\\.)*"?/y];
const STR_SQ: [TokenKind, RegExp] = ["string", /'(?:[^'\\]|\\.)*'?/y];
const NUM: [TokenKind, RegExp] = ["number", /\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)n?\b/iy];

const SPECS: Record<SyntaxLang, LangSpec> = {
  js: {
    rules: [
      ["comment", /\/\/.*/y],
      ["comment", /\/\*.*?(?:\*\/|$)/y],
      STR_DQ,
      STR_SQ,
      ["string", /`(?:[^`\\]|\\.)*`?/y],
      NUM,
    ],
    keywords: words(
      "import export from as default const let var function return if else for while do switch case break continue new delete typeof instanceof in of class extends super this null undefined true false try catch finally throw async await yield interface type enum implements private public protected readonly static declare namespace keyof satisfies void never unknown any"
    ),
    isType: pascal,
    wholeLineComment: /^\s*\*(?:\s|\/|$)/,
  },
  json: {
    rules: [STR_DQ, NUM],
    keywords: words("true false null"),
  },
  css: {
    rules: [
      ["comment", /\/\*.*?(?:\*\/|$)/y],
      STR_DQ,
      STR_SQ,
      ["keyword", /@[\w-]+/y],
      ["number", /#[\da-f]{3,8}\b/iy],
      ["number", /-?\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|dvh|ms|s|deg|fr|ch)?\b/y],
      ["keyword", /!important/y],
    ],
    keywords: words("var calc min max clamp color-mix inherit initial none auto"),
    wholeLineComment: /^\s*\*(?:\s|\/|$)/,
  },
  md: {
    rules: [
      ["keyword", /^#{1,6} .*/y],
      ["comment", /^\s*>.*/y],
      ["string", /`[^`]*`?/y],
      ["type", /\*\*[^*]+\*\*/y],
      ["keyword", /^\s*(?:[-*+]|\d+\.) /y],
    ],
    keywords: new Set(),
  },
  py: {
    rules: [
      ["comment", /#.*/y],
      ["string", /(?:[rbfu]{0,2})(?:"""|''')(?:.*?(?:"""|'''|$))/iy],
      ["string", /[rbfu]{0,2}"(?:[^"\\]|\\.)*"?/iy],
      ["string", /[rbfu]{0,2}'(?:[^'\\]|\\.)*'?/iy],
      ["type", /@[\w.]+/y],
      NUM,
    ],
    keywords: words(
      "def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield async await global nonlocal del assert None True False self"
    ),
    isType: pascal,
  },
  sh: {
    rules: [
      ["comment", /#.*/y],
      STR_DQ,
      STR_SQ,
      ["type", /\$\{?[\w@#?*!-]+\}?/y],
      NUM,
    ],
    keywords: words("if then else elif fi for in do done while until case esac function return export local readonly set unset source exit echo cd"),
  },
};

const IDENT = /[A-Za-z_$][\w$]*/y;
/** Bundan uzun satır (sıkıştırılmış dosya) renklendirilmez. */
const MAX_LINE = 2000;

export function highlightLine(text: string, lang: SyntaxLang): Token[] {
  if (!text || text.length > MAX_LINE) return [{ kind: "plain", text }];
  const spec = SPECS[lang];
  if (spec.wholeLineComment?.test(text)) return [{ kind: "comment", text }];
  const out: Token[] = [];
  let plain = "";
  const push = (kind: TokenKind, t: string) => {
    if (plain) out.push({ kind: "plain", text: plain });
    plain = "";
    out.push({ kind, text: t });
  };
  let i = 0;
  scan: while (i < text.length) {
    for (const [kind, re] of spec.rules) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m && m[0].length > 0) {
        push(kind, m[0]);
        i += m[0].length;
        continue scan;
      }
    }
    IDENT.lastIndex = i;
    const id = IDENT.exec(text);
    if (id) {
      const w = id[0];
      if (spec.keywords.has(w)) push("keyword", w);
      else if (spec.isType?.(w)) push("type", w);
      else plain += w;
      i += w.length;
      continue;
    }
    plain += text[i++];
  }
  if (plain) out.push({ kind: "plain", text: plain });
  return out;
}
