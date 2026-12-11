import { useId, useState } from "react";
import { ForumMarkdown } from "./ForumMarkdown";

interface Props {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  required?: boolean;
  label?: string;
}

/** Campo de texto com abas "Escrever" e "Pré-visualizar" (Markdown). */
export function MarkdownEditor({ value, onChange, rows = 4, placeholder, required, label }: Props) {
  const [tab, setTab] = useState<"write" | "preview">("write");
  const id = useId();
  const tabClass = (active: boolean) =>
    `px-3 py-1 text-xs rounded-md font-medium ${active ? "bg-indigo-50 text-indigo-700" : "text-gray-500 hover:bg-gray-50"}`;

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div role="tablist" aria-label="Modo do editor" className="flex gap-1">
          <button type="button" role="tab" aria-selected={tab === "write"} className={tabClass(tab === "write")} onClick={() => setTab("write")}>
            Escrever
          </button>
          <button type="button" role="tab" aria-selected={tab === "preview"} className={tabClass(tab === "preview")} onClick={() => setTab("preview")}>
            Pré-visualizar
          </button>
        </div>
        <span className="text-xs text-gray-400">Aceita Markdown: **negrito**, listas, `código`, links</span>
      </div>
      {tab === "write" ? (
        <textarea
          id={id}
          aria-label={label}
          required={required}
          rows={rows}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      ) : (
        <div role="tabpanel" className="w-full min-h-20 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
          {value.trim() ? <ForumMarkdown content={value} /> : <p className="text-gray-400">Nada para pré-visualizar.</p>}
        </div>
      )}
    </div>
  );
}
