import { useEffect, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowUpRight, Check, LockKeyhole } from "lucide-react";
import { useMotionPreference } from "./motion-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export function Wordmark() { return <a className="wordmark" href="/" aria-label="Fallon home"><svg className="brand-icon" viewBox="0 0 28 32" fill="none" aria-hidden="true"><path d="M14 28V11M14 19C5 19 3 12 4 5c8 0 12 5 10 14ZM14 24c8-1 12-7 10-14-7 1-11 6-10 14Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>fallon<span className="text-primary">.</span></a>; }
export function Reveal({ children, delay = 0, hero = false, className = "" }: { children: ReactNode; delay?: number; hero?: boolean; className?: string }) {
  const { reduced } = useMotionPreference();
  const [ready, setReady] = useState(false);
  useEffect(() => { const id = setTimeout(() => setReady(true), 2500); return () => clearTimeout(id); }, []);
  const final = { opacity: 1, y: 0, filter: "blur(0px)" };
  return <motion.div className={className} initial={reduced ? false : { opacity: 0, y: 24, filter: "blur(6px)" }} animate={hero || ready || reduced ? final : false} whileInView={final} viewport={{ once: true, amount: .15 }} transition={{ duration: reduced || ready ? 0 : .66, delay: reduced || ready ? 0 : delay, ease: [.22, 1, .36, 1] }}>{children}</motion.div>;
}
export function ReceiptChart() {
  const { reduced } = useMotionPreference();
  return <><svg viewBox="0 0 280 100" className="chart" role="img" aria-label="Illustrative verified care payments increasing through the week"><path d="M0 25H280M0 55H280M0 85H280" className="chart-grid"/><path d="M5 85C25 80 28 60 48 65S72 80 95 55S123 36 140 45S167 28 188 31S217 18 235 15S253 7 275 6V100H5Z" className="chart-fill"/><motion.path d="M5 85C25 80 28 60 48 65S72 80 95 55S123 36 140 45S167 28 188 31S217 18 235 15S253 7 275 6" className="chart-line" initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduced ? 0 : 1, delay: reduced ? 0 : 1 }}/><circle cx="275" cy="6" r="5" className="chart-dot"/></svg><div className="chart-days">{["M","T","W","T","F","S","S"].map((day,i) => <span key={i}>{day}</span>)}</div></>;
}
export function StageNotice({ action, onClose }: { action: string | null; onClose: () => void }) {
  return <Dialog open={action !== null} onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="rounded-3xl max-w-[calc(100%-32px)] sm:max-w-md"><LockKeyhole className="text-primary size-7"/><DialogTitle>{action}</DialogTitle><DialogDescription>This isn't part of the hackathon demo yet. You can try the guided demo, join with the demo invite, open the sponsor console, or verify a receipt.</DialogDescription><div className="flex gap-2 flex-wrap"><Button variant="fallon" asChild><a href="/demo">Open the guided demo <ArrowUpRight/></a></Button><Button variant="fallon-outline" onClick={onClose}>Back to Fallon</Button></div></DialogContent></Dialog>;
}
export function Verified() { return <span className="receipt-status"><Check size={15}/> Receipt verified</span>; }