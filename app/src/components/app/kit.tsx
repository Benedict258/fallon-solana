import { type ReactNode, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Loader2, X } from "lucide-react";

export const DemoBadge = ({ children = "Demo" }: { children?: ReactNode }) => <span className="demo-badge">{children}</span>;
export const Spinner = ({ size = 16 }: { size?: number }) => <Loader2 size={size} className="animate-spin" aria-hidden />;
export function Btn({ children, onClick, kind = "primary", busy, disabled, className = "", type = "button" }: { children: ReactNode; onClick?: () => void; kind?: "primary" | "outline" | "link"; busy?: boolean; disabled?: boolean; className?: string; type?: "button" | "submit" }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} className={`fallon-button fallon-${kind} ${className}`} aria-busy={busy || undefined}>
      {busy && <Spinner />}{children}
    </button>
  );
}
export function ErrorNote({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div role="alert" className="card small" style={{ borderColor: "var(--destructive)", background: "var(--error-tint)", color: "var(--destructive)" }}>{error}</div>;
}
export function Sheet({ open, onClose, title, children, label }: { open: boolean; onClose: () => void; title: string; children: ReactNode; label?: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-label={label ?? title} className="sheet" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={{ type: "spring", damping: 28, stiffness: 300 }} onClick={(e) => e.stopPropagation()}>
            <div className="between" style={{ marginBottom: 12 }}>
              <h2 className="screen-title" style={{ fontSize: 26 }}>{title}</h2>
              <button aria-label="Close" onClick={onClose} className="chip" style={{ minHeight: 36, width: 36, padding: 0, justifyContent: "center" }}><X size={16} /></button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
export function Screen({ eyebrow, title, sub, children, right }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; children?: ReactNode; right?: ReactNode }) {
  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="stack" style={{ gap: 18 }}>
      <header>
        <div className="between">{eyebrow ? <p className="eyebrow">{eyebrow}</p> : <span />}{right}</div>
        <h1 className="screen-title" style={{ marginTop: 6 }}>{title}</h1>
        {sub && <p className="screen-sub">{sub}</p>}
      </header>
      {children}
    </motion.section>
  );
}
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
