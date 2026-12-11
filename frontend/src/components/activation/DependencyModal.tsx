import { useState, type FormEvent } from "react";
import { api } from "../../api";
import type { ActivationProject, ArtifactDependency } from "../../types";
import { Modal } from "../Modal";
import { wouldCreateCycle } from "../../lib/schedule";

interface Props {
  project: ActivationProject;
  artifactId: string;
  edges: ArtifactDependency[];
  onClose: () => void;
  onSaved: () => void;
}

/** Edição das dependências de uma etapa: marca de quais outras etapas do projeto ela espera. */
export function DependencyModal({ project, artifactId, edges, onClose, onSaved }: Props) {
  const all = project.phases.flatMap((ph) => ph.artifacts.map((a) => ({ ...a, phaseName: ph.name })));
  const artifact = all.find((a) => a.id === artifactId);
  const initial = edges.filter((e) => e.artifactId === artifactId).map((e) => e.dependsOnId);
  const [selected, setSelected] = useState<Set<string>>(new Set(initial));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Grafo sem as dependências atuais desta etapa, para testar cada escolha contra o resto.
  const others = edges.filter((e) => e.artifactId !== artifactId);
  const cycleWith = (id: string) => wouldCreateCycle(others, artifactId, id);

  function toggle(id: string) {
    setError(null);
    if (!selected.has(id) && cycleWith(id)) {
      const name = all.find((a) => a.id === id)?.name ?? "essa etapa";
      setError(`Não dá para depender de "${name}": ela já depende, direta ou indiretamente, de "${artifact?.name}". Isso criaria um ciclo.`);
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.setArtifactDependencies(artifactId, [...selected]);
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const candidates = all.filter((a) => a.id !== artifactId);

  return (
    <Modal title={`Dependências de "${artifact?.name ?? "etapa"}"`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-xs text-gray-500">
          Marque as etapas que precisam terminar antes desta. Enquanto alguma não for concluída, esta fica marcada como bloqueada e a
          previsão de término considera a espera.
        </p>
        {candidates.length === 0 ? (
          <p className="text-sm text-gray-400">Este projeto não tem outras etapas.</p>
        ) : (
          <ul className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg">
            {candidates.map((a) => {
              const blockedByCycle = !selected.has(a.id) && cycleWith(a.id);
              return (
                <li key={a.id}>
                  <label className="flex items-start gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50">
                    <input
                      type="checkbox"
                      checked={selected.has(a.id)}
                      onChange={() => toggle(a.id)}
                      className="h-4 w-4 mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      <span className={a.status === "concluido" ? "text-gray-400" : "text-gray-700"}>{a.name}</span>
                      <span className="block text-xs text-gray-400">
                        {a.phaseName}
                        {a.status === "concluido" ? " · concluída" : ""}
                        {blockedByCycle ? " · já depende desta etapa (formaria um ciclo)" : ""}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-50">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50">
            {saving ? "Salvando…" : "Salvar dependências"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
