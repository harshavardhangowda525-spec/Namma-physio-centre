import { Check, Search, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { get, post } from "./api";
import { useAuth } from "./auth";
import { Button, ErrorNote, useToast } from "./ui";

export type PickedPatient = { id: number; name: string; patientCode?: string; phone?: string | null };

export type PendingNewPatient = {
  name: string;
  phone: string;
  gender: string;
};

export function PatientPicker({
  value,
  onChange,
  autoFocus,
  allowInlineCreate = true,
  onPendingNewChange,
}: {
  value: PickedPatient | null;
  onChange: (p: PickedPatient | null) => void;
  autoFocus?: boolean;
  allowInlineCreate?: boolean;
  onPendingNewChange?: (draft: PendingNewPatient | null) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const canCreate = allowInlineCreate && can("patients.write");

  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedPatient[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const [creatingInline, setCreatingInline] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newGender, setNewGender] = useState("");
  const [savingNew, setSavingNew] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await get<{ items: (PickedPatient & { anonymisedAt: string | null })[] }>(
          `/patients?q=${encodeURIComponent(q)}&limit=8`,
        );
        setResults(r.items.filter((p) => !p.anonymisedAt));
        setActive(0);
        setOpen(true);
      } catch {
        setResults([]);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [q]);

  // Keep parent informed if the user typed a new patient inline (so clicking "Create invoice" directly also works!)
  useEffect(() => {
    if (!onPendingNewChange) return;
    if (value) {
      onPendingNewChange(null);
      return;
    }
    if (creatingInline && newName.trim().length >= 2) {
      onPendingNewChange({
        name: newName.trim(),
        phone: newPhone.trim(),
        gender: newGender,
      });
      return;
    }
    if (!creatingInline && q.trim().length >= 2 && results.length === 0) {
      onPendingNewChange({
        name: q.trim(),
        phone: "",
        gender: "",
      });
      return;
    }
    onPendingNewChange(null);
  }, [value, creatingInline, newName, newPhone, newGender, q, results.length, onPendingNewChange]);

  function startInlineCreate(prefillName = "") {
    setCreateErr(null);
    setNewName(prefillName.trim());
    setCreatingInline(true);
    setOpen(false);
  }

  async function saveInlinePatient() {
    const trimmedName = newName.trim();
    if (trimmedName.length < 2) {
      setCreateErr("Enter the patient's full name (at least 2 characters)");
      return;
    }
    setSavingNew(true);
    setCreateErr(null);
    try {
      const created = await post<{ id: number; code: string }>("/patients", {
        name: trimmedName,
        phone: newPhone.trim() || null,
        gender: newGender || null,
        consentRecorded: true,
      });
      const picked: PickedPatient = {
        id: created.id,
        name: trimmedName,
        patientCode: created.code,
        phone: newPhone.trim() || null,
      };
      setCreatingInline(false);
      setQ("");
      setNewName("");
      setNewPhone("");
      setNewGender("");
      toast(`Patient ${trimmedName} (${created.code}) registered and saved to Patients`);
      onChange(picked);
    } catch (e) {
      setCreateErr((e as Error).message);
    } finally {
      setSavingNew(false);
    }
  }

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-sm">
        <div className="min-w-0">
          <span className="font-semibold text-navy-900">{value.name}</span>
          {value.patientCode && <span className="ml-2 text-xs text-muted">{value.patientCode}</span>}
          {value.phone && <span className="ml-2 text-xs text-muted">· {value.phone}</span>}
        </div>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Change patient"
          className="ml-2 shrink-0 text-muted hover:text-navy-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  if (creatingInline && canCreate) {
    return (
      <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/50 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800">
            <UserPlus className="h-3.5 w-3.5" /> Register new patient (saved automatically to Patients list)
          </span>
          <button
            type="button"
            onClick={() => {
              setCreatingInline(false);
              setCreateErr(null);
            }}
            className="text-xs font-semibold text-muted hover:text-navy-900"
          >
            Search existing
          </button>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-[1.4fr_1fr_130px]">
          <input
            className="input bg-white"
            placeholder="Patient full name *"
            aria-label="New patient full name"
            value={newName}
            autoFocus
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveInlinePatient();
              }
            }}
          />
          <input
            className="input bg-white"
            placeholder="Mobile number (optional)"
            aria-label="New patient mobile number"
            inputMode="tel"
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveInlinePatient();
              }
            }}
          />
          <select
            className="input bg-white"
            aria-label="New patient gender"
            value={newGender}
            onChange={(e) => setNewGender(e.target.value)}
          >
            <option value="">Gender (opt.)</option>
            <option value="Female">Female</option>
            <option value="Male">Male</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <ErrorNote error={createErr} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted">
            Click <strong>Register &amp; select</strong> now, or simply fill the bill below and click <strong>Create invoice</strong>.
          </p>
          <Button type="button" size="sm" loading={savingNew} onClick={saveInlinePatient}>
            <Check className="h-3.5 w-3.5" /> Register &amp; select
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            className="input pl-9"
            placeholder={canCreate ? "Search existing or type new patient name…" : "Search patient by name, phone or ID"}
            value={q}
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={open}
            aria-label="Search patient"
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => q.trim() && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 180)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, Math.max(0, results.length - 1)));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              }
              if (e.key === "Enter") {
                if (results[active]) {
                  e.preventDefault();
                  onChange(results[active]);
                } else if (canCreate && q.trim().length >= 2) {
                  e.preventDefault();
                  startInlineCreate(q);
                }
              }
            }}
          />
          {open && q.trim() && (
            <ul role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-line bg-white shadow-lg">
              {results.map((p, i) => (
                <li key={p.id} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    onMouseDown={() => onChange(p)}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm hover:bg-teal-50 ${
                      i === active ? "bg-teal-50" : ""
                    }`}
                  >
                    <span className="font-medium text-navy-900">{p.name}</span>
                    <span className="text-xs text-muted">
                      {p.patientCode}
                      {p.phone ? ` · ${p.phone}` : ""}
                    </span>
                  </button>
                </li>
              ))}
              {canCreate && q.trim().length >= 2 && (
                <li className={results.length > 0 ? "border-t border-line" : ""}>
                  <button
                    type="button"
                    onMouseDown={() => startInlineCreate(q)}
                    className="flex w-full items-center gap-2 bg-teal-50/70 px-4 py-3 text-left text-sm font-semibold text-teal-800 hover:bg-teal-100/70"
                  >
                    <UserPlus className="h-4 w-4 shrink-0" />
                    <span>
                      Register &ldquo;{q.trim()}&rdquo; as a new patient right here
                    </span>
                  </button>
                </li>
              )}
              {!canCreate && results.length === 0 && (
                <li className="px-4 py-3 text-sm text-muted">No matching patients found.</li>
              )}
            </ul>
          )}
        </div>
        {canCreate && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => startInlineCreate(q)}
            className="shrink-0 !px-3.5"
            title="Register a new patient directly inside this bill"
          >
            <UserPlus className="h-4 w-4" /> <span className="hidden sm:inline">New patient</span>
          </Button>
        )}
      </div>
    </div>
  );
}
