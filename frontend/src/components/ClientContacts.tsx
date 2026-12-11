import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { ClientContact, ClientContactInput, ContactRole } from "../types";
import { Modal } from "./Modal";

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  decisor: "Decisor",
  tecnico: "Técnico",
  financeiro: "Financeiro",
  operacional: "Operacional",
  outro: "Outro",
};

const PAGE_SIZE = 20;
// Mesmas regras da API (backend/src/modules/clients/contacts.ts).
const PHONE_RE = /^\+?[0-9()\-.\s]{8,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INPUT = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500";

export interface ContactFormValues {
  name: string;
  jobTitle: string;
  email: string;
  phone: string;
  role: ContactRole;
  isPrimary: boolean;
}

export type ContactFormErrors = Partial<Record<"name" | "jobTitle" | "email" | "phone", string>>;

export function validateContact(v: ContactFormValues): ContactFormErrors {
  const errors: ContactFormErrors = {};
  const name = v.name.trim();
  if (!name) errors.name = "Informe o nome do contato.";
  else if (name.length > 160) errors.name = "O nome aceita no máximo 160 caracteres.";
  if (v.jobTitle.trim().length > 120) errors.jobTitle = "O cargo aceita no máximo 120 caracteres.";
  const email = v.email.trim();
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) errors.email = "Informe um email válido, como nome@empresa.com.br.";
  const phone = v.phone.trim();
  if (phone && !PHONE_RE.test(phone)) errors.phone = "Informe um telefone válido, com DDD. Ex.: +55 11 5550-0101.";
  return errors;
}

function toInput(v: ContactFormValues): ClientContactInput {
  return {
    name: v.name.trim(),
    jobTitle: v.jobTitle.trim() || null,
    email: v.email.trim() || null,
    phone: v.phone.trim() || null,
    role: v.role,
    isPrimary: v.isPrimary,
  };
}

/** Lista de contatos do Cliente 360, com criação, edição, remoção e marcação do contato principal. */
export function ClientContacts({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const [items, setItems] = useState<ClientContact[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [form, setForm] = useState<{ contact: ClientContact | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .getClientContacts(clientId, { limit: PAGE_SIZE })
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => setError(err.message ?? "Não foi possível carregar os contatos."))
      .finally(() => setLoading(false));
  }, [clientId]);

  useEffect(load, [load]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const res = await api.getClientContacts(clientId, { limit: PAGE_SIZE, offset: items.length });
      setItems((prev) => [...prev, ...res.items]);
      setTotal(res.total);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setLoadingMore(false);
    }
  }

  async function makePrimary(c: ClientContact) {
    setBusyId(c.id);
    setActionError(null);
    try {
      await api.updateClientContact(clientId, c.id, { isPrimary: true });
      load();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(c: ClientContact) {
    setBusyId(c.id);
    setActionError(null);
    try {
      await api.deleteClientContact(clientId, c.id);
      setRemoving(null);
      load();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5" aria-labelledby="contatos-titulo">
      <div className="flex items-center justify-between mb-4 gap-2">
        <h2 id="contatos-titulo" className="font-semibold text-sm">
          Contatos {!loading && !error && <span className="text-gray-400 font-normal">({total})</span>}
        </h2>
        {canEdit && (
          <button onClick={() => setForm({ contact: null })} className="text-xs font-medium text-indigo-600 hover:underline">
            + Adicionar contato
          </button>
        )}
      </div>

      {actionError && (
        <p role="alert" className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5 mb-3">
          {actionError}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-gray-400" role="status">Carregando contatos…</p>
      ) : error ? (
        <div role="alert" className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button onClick={load} className="font-medium underline shrink-0">Tentar de novo</button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-500">
          Nenhum contato cadastrado para este cliente.
          {canEdit ? " Use “Adicionar contato” para registrar quem fala pelo cliente." : ""}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100">
            {items.map((c) => (
              <li key={c.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium flex items-center gap-2 flex-wrap">
                    <span className="break-words">{c.name}</span>
                    {c.is_primary && (
                      <span className="text-[11px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-full px-2 py-0.5">
                        Principal
                      </span>
                    )}
                    <span className="text-[11px] font-medium bg-gray-100 text-gray-700 rounded-full px-2 py-0.5">
                      {CONTACT_ROLE_LABELS[c.role] ?? c.role}
                    </span>
                  </p>
                  {c.job_title && <p className="text-xs text-gray-500">{c.job_title}</p>}
                  <p className="text-xs text-gray-600 mt-0.5 flex gap-x-3 gap-y-0.5 flex-wrap">
                    {c.email ? (
                      <a href={`mailto:${c.email}`} className="text-indigo-700 hover:underline break-all">{c.email}</a>
                    ) : (
                      <span className="text-gray-500">Sem email</span>
                    )}
                    {c.phone ? (
                      <a href={`tel:${c.phone.replace(/[^+\d]/g, "")}`} className="text-indigo-700 hover:underline">{c.phone}</a>
                    ) : (
                      <span className="text-gray-500">Sem telefone</span>
                    )}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-3 text-xs shrink-0 flex-wrap">
                    {removing === c.id ? (
                      <>
                        <span className="text-gray-700">Remover {c.name}?</span>
                        <button
                          onClick={() => remove(c)}
                          disabled={busyId === c.id}
                          className="font-medium text-rose-700 hover:underline disabled:opacity-50"
                        >
                          {busyId === c.id ? "Removendo…" : "Sim, remover"}
                        </button>
                        <button onClick={() => setRemoving(null)} className="text-gray-600 hover:underline">Cancelar</button>
                      </>
                    ) : (
                      <>
                        {!c.is_primary && (
                          <button
                            onClick={() => makePrimary(c)}
                            disabled={busyId === c.id}
                            aria-label={`Tornar ${c.name} o contato principal`}
                            className="font-medium text-indigo-700 hover:underline disabled:opacity-50"
                          >
                            Tornar principal
                          </button>
                        )}
                        <button
                          onClick={() => setForm({ contact: c })}
                          aria-label={`Editar ${c.name}`}
                          className="font-medium text-indigo-700 hover:underline"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() => setRemoving(c.id)}
                          aria-label={`Remover ${c.name}`}
                          className="font-medium text-rose-700 hover:underline"
                        >
                          Remover
                        </button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {items.length < total && (
            <div className="flex justify-center pt-3">
              <button onClick={loadMore} disabled={loadingMore} className="text-xs font-medium text-indigo-600 hover:underline disabled:opacity-50">
                {loadingMore ? "Carregando…" : `Carregar mais (${items.length} de ${total})`}
              </button>
            </div>
          )}
        </>
      )}

      {form && (
        <ContactModal
          clientId={clientId}
          contact={form.contact}
          hasPrimary={items.some((i) => i.is_primary)}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            load();
          }}
        />
      )}
    </section>
  );
}

function ContactModal({
  clientId,
  contact,
  hasPrimary,
  onClose,
  onSaved,
}: {
  clientId: string;
  contact: ClientContact | null;
  hasPrimary: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<ContactFormValues>({
    name: contact?.name ?? "",
    jobTitle: contact?.job_title ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
    role: contact?.role ?? "outro",
    isPrimary: contact?.is_primary ?? false,
  });
  const [errors, setErrors] = useState<ContactFormErrors>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof ContactFormValues>(key: K, value: ContactFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const found = validateContact(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setApiError(null);
    try {
      const input = toInput(values);
      if (contact) await api.updateClientContact(clientId, contact.id, input);
      else await api.createClientContact(clientId, input);
      onSaved();
    } catch (err: any) {
      setApiError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof ContactFormErrors) => ({
    "aria-invalid": errors[key] ? (true as const) : undefined,
    "aria-describedby": errors[key] ? `contato-${key}-erro` : undefined,
  });
  const fieldError = (key: keyof ContactFormErrors) =>
    errors[key] ? (
      <span id={`contato-${key}-erro`} className="block text-xs text-rose-700 mt-1">{errors[key]}</span>
    ) : null;

  return (
    <Modal title={contact ? "Editar contato" : "Adicionar contato"} onClose={onClose}>
      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        <label className="block text-xs font-medium text-gray-600">
          Nome
          <input autoFocus required maxLength={160} value={values.name} onChange={(e) => set("name", e.target.value)} className={INPUT} {...field("name")} />
          {fieldError("name")}
        </label>
        <label className="block text-xs font-medium text-gray-600">
          Cargo (opcional)
          <input maxLength={120} value={values.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} className={INPUT} {...field("jobTitle")} />
          {fieldError("jobTitle")}
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-gray-600">
            Email (opcional)
            <input type="email" value={values.email} onChange={(e) => set("email", e.target.value)} className={INPUT} {...field("email")} />
            {fieldError("email")}
          </label>
          <label className="block text-xs font-medium text-gray-600">
            Telefone (opcional)
            <input type="tel" value={values.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+55 11 5550-0101" className={INPUT} {...field("phone")} />
            {fieldError("phone")}
          </label>
        </div>
        <label className="block text-xs font-medium text-gray-600">
          Papel no cliente
          <select value={values.role} onChange={(e) => set("role", e.target.value as ContactRole)} className={INPUT}>
            {Object.entries(CONTACT_ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={values.isPrimary} onChange={(e) => set("isPrimary", e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>
            Contato principal
            {hasPrimary && !contact?.is_primary && values.isPrimary && (
              <span className="block text-xs text-gray-500">O contato principal atual deixará de ser o principal.</span>
            )}
          </span>
        </label>
        {apiError && (
          <p role="alert" className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{apiError}</p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50">
            {saving ? "Salvando…" : contact ? "Salvar" : "Adicionar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
