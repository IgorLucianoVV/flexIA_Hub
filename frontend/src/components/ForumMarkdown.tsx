import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** Só estes protocolos viram link clicável; `javascript:`, `data:` etc. são descartados. */
const SAFE_URL = /^(https?:|mailto:)/i;

function safeUrl(url: string): string {
  const trimmed = url.trim();
  // Links relativos/âncoras (sem protocolo) são aceitos; qualquer protocolo fora da lista não.
  if (SAFE_URL.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "";
  return trimmed;
}

const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">
      {children}
    </a>
  ),
  // pre-line preserva as quebras de linha simples de conteúdo antigo, escrito em texto puro.
  p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
};

/**
 * Renderiza o texto de tópicos e respostas do fórum como Markdown (GFM).
 *
 * Segurança: o react-markdown não interpreta HTML cru (ele aparece como texto), imagens são
 * desativadas (evitam rastreio por URL externa), os links só aceitam http(s)/mailto e abrem
 * com rel `noopener noreferrer nofollow ugc`.
 */
export function ForumMarkdown({ content }: { content: string }) {
  return (
    <div className="doc-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        urlTransform={safeUrl}
        disallowedElements={["img", "h1", "h2", "h3", "h4", "h5", "h6"]}
        unwrapDisallowed
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
